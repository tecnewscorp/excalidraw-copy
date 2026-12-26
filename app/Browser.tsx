'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, confirmPurge, formatDate, type PurgeSummary, formatSize, sendFile } from './client.ts';
import { Card } from './Card.tsx';
import { MoveDialog, type Moving } from './MoveDialog.tsx';
import { Viewer, canPreview } from './Viewer.tsx';
import type { Scan } from './FileLink.tsx';

type Item = { id: string; kind: 'folder' | 'file'; name: string; updatedAt: string; deletedAt: string | null; size: number | null; scan: Scan | null; version: number | null; level?: number; folder?: string | null; path?: string[] };
type Folder = { items: Item[]; path: { id: string; name: string }[]; level: number; more?: boolean; space?: { used: number; limit: number } | null; canEmpty?: boolean; purged?: { id: number; name: string; createdAt: string; actor: string }[] };
type Sending = { key: number; name: string; ratio: number; error?: string };

type Moved = { ids: string[]; what: string; to: string; from: string | null; exposed: boolean };

/** Distingue itens da própria lista de arquivos vindos do computador. */
const DRAG = 'application/x-acervo-itens';

let nextKey = 0;

export function Browser({ folder = null, inTrash = false }: { folder?: string | null; inTrash?: boolean }) {
  const [parent, setParent] = useState<string | null>(folder);
  const [typed, setTyped] = useState('');
  const [term, setTerm] = useState('');
  const [data, setData] = useState<Folder | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [viewing, setViewing] = useState<Item | null>(null);
  const [error, setError] = useState('');
  const [sending, setSending] = useState<Sending[]>([]);
  const [dragging, setDragging] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [moving, setMoving] = useState<Moving | null>(null);
  const [moved, setMoved] = useState<Moved | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const dragged = useRef<Item[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    try {
      const r = inTrash
        ? { ...(await api<Omit<Folder, 'path' | 'level'>>('/api/trash')), path: [], level: 0 }
        : term ? { ...(await api<{ items: Item[]; more: boolean }>(`/api/search?q=${encodeURIComponent(term)}`)), path: [], level: 0 }
        : await api<Folder>(`/api/nodes${parent ? `?parent=${parent}` : ''}`);
      if (id === request.current) setData(r);
    } catch (e) { if (id === request.current) setError((e as Error).message); }
  }, [parent, inTrash, term]);
  useEffect(() => { void load(); }, [load]);

  // Espera a digitação parar. Uma letra só ainda não é busca.
  useEffect(() => {
    const next = typed.trim().length < 2 ? '' : typed.trim();
    const t = setTimeout(() => { setTerm(next); setError(''); }, next ? 250 : 0);
    return () => clearTimeout(t);
  }, [typed]);

  const go = (id: string | null) => {
    setTyped(''); setTerm('');
    if (id === parent && !term) return void load();
    setData(null); setSelected(null); setError(''); setPicked(new Set()); setParent(id);
  };
  const act = async (fn: () => Promise<unknown>) => {
    setError('');
    try { await fn(); } catch (e) { setError((e as Error).message); }
    await load();
  };

  const movable = (it: Item) => !inTrash && !term && (it.level ?? 0) >= 3;
  const chosen = data?.items.filter((it) => movable(it) && picked.has(it.id)) ?? [];
  const moveTo = async (items: { id: string; name: string }[], to: string | null, name: string) => {
    const ids = items.map((i) => i.id);
    const r = await api<{ from: string | null; exposed: boolean }>('/api/nodes/move', 'POST', { ids, parentId: to });
    setMoved({ ids, what: items.length === 1 ? `"${items[0]!.name}" foi movido` : `${items.length} itens foram movidos`, to: name, ...r });
    setPicked(new Set()); setSelected(null); setError('');
    await load();
  };
  /** Pastas e caminho aceitam itens arrastados da lista. */
  const dropOn = (id: string | null, name: string) => inTrash ? {} : {
    'data-over': over === (id ?? 'raiz') || undefined,
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG) || dragged.current.some((d) => d.id === id)) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(id ?? 'raiz');
    },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); },
    onDrop: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG)) return;
      e.preventDefault(); setOver(null);
      const items = dragged.current;
      if (items.length && !items.some((d) => d.id === id)) moveTo(items, id, name).catch((err: Error) => setError(err.message));
    },
  };

  const canWrite = !inTrash && (data?.level ?? 0) >= 2;
  const loadNow = useRef(load);
  useEffect(() => { loadNow.current = load; }, [load]);

  const send = async (files: File[]) => {
    const target = parent;
    const jobs = files.map((file) => ({ key: ++nextKey, file }));
    setSending((s) => [...s, ...jobs.map(({ key, file }) => ({ key, name: file.name, ratio: 0 }))]);
    for (const { key, file } of jobs) {
      const patch = (p: Partial<Sending>) => setSending((s) => s.map((x) => (x.key === key ? { ...x, ...p } : x)));
      try {
        await sendFile(file, { begin: '/api/uploads', base: '/api/uploads', body: { parentId: target } }, (ratio) => patch({ ratio }));
        setSending((s) => s.filter((x) => x.key !== key));
        await loadNow.current();
      } catch (e) { patch({ error: (e as Error).message }); }
    }
  };

  return (
    <div className={selected ? 'shell with-card' : 'shell'}>
      <main
        className={dragging ? 'files dragging' : 'files'}
        onDragOver={(e) => { if (canWrite && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true); } }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }}
        onDrop={(e) => {
          if (!canWrite || !e.dataTransfer.types.includes('Files')) return;
          e.preventDefault(); setDragging(false);
          // Pastas arrastadas não têm conteúdo legível aqui.
          const files = [...e.dataTransfer.items].filter((i) => i.kind === 'file' && !i.webkitGetAsEntry()?.isDirectory).map((i) => i.getAsFile()).filter((f) => f !== null);
          if (files.length) void send(files); else setError('Arraste arquivos, não pastas.');
        }}
      >
        {!inTrash && <input type="search" className="search" aria-label="Buscar arquivos e pastas" placeholder="Buscar em todas as pastas" maxLength={200}
          value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setTyped(''); }} />}
        <div className="bar">
          <h1>
            {inTrash ? 'Lixeira' : term ? `Resultados para "${term}"` : <>
              {data?.path.length ? <button className="crumb" onClick={() => go(null)} {...dropOn(null, 'Arquivos')}>Arquivos</button> : 'Arquivos'}
              {data?.path.map((p, i, all) => (
                <span key={p.id}><span className="sep" aria-hidden>/</span>{i === all.length - 1 ? p.name : <button className="crumb" onClick={() => go(p.id)} {...dropOn(p.id, p.name)}>{p.name}</button>}</span>
              ))}
            </>}
          </h1>
          {chosen.length > 0 && <div className="actions">
            <button className="primary" onClick={() => setMoving({ items: chosen, from: parent })}>Mover {chosen.length === 1 ? '1 item' : `${chosen.length} itens`}</button>
            <button onClick={() => setPicked(new Set())}>Limpar seleção</button>
          </div>}
          {canWrite && chosen.length === 0 && <div className="actions">
            <button onClick={() => {
              const name = prompt('Nome da pasta');
              if (name) void act(() => api('/api/nodes', 'POST', { parentId: parent, name }));
            }}>Criar pasta</button>
            <button className="primary" onClick={() => picker.current?.click()}>Enviar arquivos</button>
            <input ref={picker} type="file" multiple hidden onChange={(e) => { void send([...e.target.files!]); e.target.value = ''; }} />
          </div>}
          {inTrash && data?.canEmpty && data.items.length > 0 && <div className="actions">
            <button onClick={() => act(async () => {
              const s = await api<PurgeSummary & { before: string | null }>('/api/trash/purge');
              if (s.before && confirmPurge('Esvaziar a lixeira para sempre?', s)) await api('/api/trash/purge', 'POST', { before: s.before });
            })}>Esvaziar lixeira</button>
          </div>}
        </div>

        {error && <p role="alert" className="error">{error}</p>}
        {moved && <div className="moved" role="status">
          <span>{moved.what} para {moved.to}.{moved.exposed && <b> Essa pasta tem link público: quem tem o link também passa a ver.</b>}</span>
          <button onClick={() => act(async () => {
            await api('/api/nodes/move', 'POST', { ids: moved.ids, parentId: moved.from }); setMoved(null);
          })}>Desfazer</button>
          <button onClick={() => setMoved(null)}>Dispensar</button>
        </div>}
        {sending.length > 0 && <ul className="sending" aria-label="Envios">
          {sending.map((s) => <li key={s.key}>
            <span className="name">{s.name}</span>
            {s.error
              ? <><span className="error">{s.error}</span><button onClick={() => setSending((x) => x.filter((y) => y.key !== s.key))}>Dispensar</button></>
              : <progress value={s.ratio} aria-label={`Enviando ${s.name}`} />}
          </li>)}
        </ul>}

        {data && data.items.length === 0 && <p className="empty">{
          inTrash ? 'A lixeira está vazia.'
            : term ? 'Nenhum arquivo ou pasta com esse nome. A busca não olha o conteúdo nem a lixeira.'
            : canWrite ? 'Arraste arquivos para cá ou use "Enviar arquivos".'
            : parent ? 'Esta pasta está vazia.'
            : 'Nada foi compartilhado com você ainda. Peça acesso a quem administra os arquivos.'}</p>}
        {data && data.items.length > 0 && <table>
          <thead><tr><th>Nome</th><th className="wide">Alterado</th><th className="wide num">Tamanho</th><th><span className="sr">Ações</span></th></tr></thead>
          <tbody>{data.items.map((it) => (
            <tr key={it.id} aria-selected={selected === it.id || picked.has(it.id)} draggable={movable(it)}
              onDragStart={(e) => {
                dragged.current = picked.has(it.id) ? chosen : [it];
                e.dataTransfer.setData(DRAG, ''); e.dataTransfer.effectAllowed = 'move';
              }}
              onDragEnd={() => { dragged.current = []; setOver(null); }}
              {...(it.kind === 'folder' ? dropOn(it.id, it.name) : {})}>
              <td className={data.items.some(movable) ? 'pick' : undefined}>{movable(it) && <label className="check"><input type="checkbox" aria-label={`Selecionar ${it.name}`} checked={picked.has(it.id)}
                onChange={() => setPicked((s) => { const n = new Set(s); if (!n.delete(it.id)) n.add(it.id); return n; })} /></label>}<button className={`item ${it.kind}`} disabled={inTrash} onClick={() => (it.kind === 'folder' ? go(it.id) : canPreview(it) ? setViewing(it) : setSelected(it.id))}>
                <span>{it.name}</span>{(it.version ?? 0) > 1 && <small>versão {it.version}</small>}
              </button>
                {it.path && <button className="crumb where" onClick={() => go(it.folder ?? null)}><span className="sr">Abrir a pasta </span>{['Arquivos', ...it.path].join(' / ')}</button>}</td>
              <td className="wide">{formatDate(it.deletedAt ?? it.updatedAt)}</td>
              <td className="wide num">{it.size === null ? '' : formatSize(it.size)}</td>
              <td className="row-actions">{inTrash
                ? <><button onClick={() => act(() => api(`/api/nodes/${it.id}/restore`, 'POST'))}>Restaurar</button>
                  {(it.level ?? 0) >= 3 && <button aria-label={`Excluir ${it.name}`} onClick={() => act(async () => {
                    if (confirmPurge(`Excluir "${it.name}" para sempre?`, await api<PurgeSummary>(`/api/nodes/${it.id}/purge`))) await api(`/api/nodes/${it.id}/purge`, 'POST');
                  })}>Excluir</button>}</>
                : <button aria-label={`Abrir ficha de ${it.name}`} onClick={() => setSelected(it.id)}>Ficha</button>}</td>
            </tr>))}</tbody>
        </table>}
        {data?.more && <p className="hint">Mostrando os 100 primeiros. Digite mais uma palavra para refinar.</p>}
        {data?.purged && data.purged.length > 0 && <section className="purged">
          <h2>Excluídos para sempre</h2>
          <ul className="events">{data.purged.map((e) => <li key={e.id}><time>{formatDate(e.createdAt)}</time> <span>{e.actor} excluiu "{e.name}"</span></li>)}</ul>
        </section>}
        {data?.space && <p className="hint space">
          <progress value={data.space.used} max={data.space.limit} aria-label="Espaço usado" /> {formatSize(data.space.used)} de {formatSize(data.space.limit)} usados.
          {data.space.used > data.space.limit * 0.8 && ' Quem administra a conta pode aumentar o espaço em Plano.'}
        </p>}
      </main>

      {viewing && <Viewer file={{ id: viewing.id, name: viewing.name, size: viewing.size, scan: viewing.scan }} onClose={() => setViewing(null)} />}
      {moving && <MoveDialog moving={moving} onMove={(to, name) => moveTo(moving.items, to, name)} onClose={() => setMoving(null)} />}
      {selected && <Card key={selected} id={selected} onClose={() => setSelected(null)} onChange={load}
        onMove={(item) => setMoving({ items: [item], from: term ? data?.items.find((i) => i.id === item.id)?.folder ?? null : parent })} />}
    </div>
  );
}
