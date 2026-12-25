'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, formatDate, formatSize, sendFile } from './client.ts';
import { Card } from './Card.tsx';

type Item = { id: string; kind: 'folder' | 'file'; name: string; updatedAt: string; deletedAt: string | null; size: number | null; version: number | null; level: number };
type Folder = { items: Item[]; path: { id: string; name: string }[]; level: number };
type Sending = { key: number; name: string; ratio: number; error?: string };

let nextKey = 0;

export function Browser({ me }: { me: { name: string; org: string } }) {
  const [parent, setParent] = useState<string | null>(null);
  const [inTrash, setInTrash] = useState(false);
  const [data, setData] = useState<Folder | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [sending, setSending] = useState<Sending[]>([]);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    try {
      const r = inTrash
        ? { ...(await api<{ items: Item[] }>('/api/trash')), path: [], level: 0 }
        : await api<Folder>(`/api/nodes${parent ? `?parent=${parent}` : ''}`);
      if (id === request.current) setData(r);
    } catch (e) { if (id === request.current) setError((e as Error).message); }
  }, [parent, inTrash]);
  useEffect(() => { void load(); }, [load]);

  const go = (id: string | null, trash = false) => {
    if (id === parent && trash === inTrash) return void load();
    setData(null); setSelected(null); setError(''); setParent(id); setInTrash(trash);
  };
  const act = async (fn: () => Promise<unknown>) => {
    setError('');
    try { await fn(); } catch (e) { setError((e as Error).message); }
    await load();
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
        await sendFile(file, target, (ratio) => patch({ ratio }));
        setSending((s) => s.filter((x) => x.key !== key));
        await loadNow.current();
      } catch (e) { patch({ error: (e as Error).message }); }
    }
  };

  return (
    <div className={selected ? 'shell with-card' : 'shell'}>
      <header className="top">
        <strong className="brand">Acervo</strong>
        <span className="org">{me.org}</span>
        <nav>
          <button aria-current={!inTrash} onClick={() => go(null)}>Documentos</button>
          <button aria-current={inTrash} onClick={() => go(null, true)}>Lixeira</button>
        </nav>
        <span className="who">{me.name}</span>
        <button onClick={() => act(async () => { await api('/api/session', 'DELETE'); location.assign('/entrar'); })}>Sair</button>
      </header>

      <main
        className={dragging ? 'files dragging' : 'files'}
        onDragOver={(e) => { if (canWrite) { e.preventDefault(); setDragging(true); } }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }}
        onDrop={(e) => {
          if (!canWrite) return;
          e.preventDefault(); setDragging(false);
          // Pastas arrastadas não têm conteúdo legível aqui.
          const files = [...e.dataTransfer.items].filter((i) => i.kind === 'file' && !i.webkitGetAsEntry()?.isDirectory).map((i) => i.getAsFile()).filter((f) => f !== null);
          if (files.length) void send(files); else setError('Arraste arquivos, não pastas.');
        }}
      >
        <div className="bar">
          <h1>
            {inTrash ? 'Lixeira' : <>
              {data?.path.length ? <button className="crumb" onClick={() => go(null)}>Documentos</button> : 'Documentos'}
              {data?.path.map((p, i, all) => (
                <span key={p.id}><span className="sep" aria-hidden>/</span>{i === all.length - 1 ? p.name : <button className="crumb" onClick={() => go(p.id)}>{p.name}</button>}</span>
              ))}
            </>}
          </h1>
          {canWrite && <div className="actions">
            <button onClick={() => {
              const name = prompt('Nome da pasta');
              if (name) void act(() => api('/api/nodes', 'POST', { parentId: parent, name }));
            }}>Criar pasta</button>
            <button className="primary" onClick={() => picker.current?.click()}>Enviar arquivos</button>
            <input ref={picker} type="file" multiple hidden onChange={(e) => { void send([...e.target.files!]); e.target.value = ''; }} />
          </div>}
        </div>

        {error && <p role="alert" className="error">{error}</p>}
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
            : canWrite ? 'Arraste arquivos para cá ou use "Enviar arquivos".'
            : parent ? 'Esta pasta está vazia.'
            : 'Nada foi compartilhado com você ainda. Peça acesso a quem administra os documentos.'}</p>}
        {data && data.items.length > 0 && <table>
          <thead><tr><th>Nome</th><th className="wide">Alterado</th><th className="wide num">Tamanho</th><th><span className="sr">Ações</span></th></tr></thead>
          <tbody>{data.items.map((it) => (
            <tr key={it.id} aria-selected={selected === it.id}>
              <td><button className={`item ${it.kind}`} disabled={inTrash} onClick={() => (it.kind === 'folder' ? go(it.id) : setSelected(it.id))}>
                <span>{it.name}</span>{(it.version ?? 0) > 1 && <small>versão {it.version}</small>}
              </button></td>
              <td className="wide">{formatDate(it.deletedAt ?? it.updatedAt)}</td>
              <td className="wide num">{it.size === null ? '' : formatSize(it.size)}</td>
              <td className="row-actions">{inTrash
                ? <button onClick={() => act(() => api(`/api/nodes/${it.id}/restore`, 'POST'))}>Restaurar</button>
                : <button aria-label={`Abrir ficha de ${it.name}`} onClick={() => setSelected(it.id)}>Ficha</button>}</td>
            </tr>))}</tbody>
        </table>}
      </main>

      {selected && <Card key={selected} id={selected} onClose={() => setSelected(null)} onChange={load} />}
    </div>
  );
}
