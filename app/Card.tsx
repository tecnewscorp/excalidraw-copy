'use client';
import { useCallback, useEffect, useState } from 'react';
import { FileLink, type Scan } from './FileLink.tsx';
import { Viewer, canPreview, type Viewable } from './Viewer.tsx';
import { ShareLinks } from './ShareLinks.tsx';
import { api, formatDate, formatSize } from './client.ts';

type Details = {
  id: string; name: string; kind: 'folder' | 'file'; level: number;
  versions: { id: string; number: number; size: number; sha256: string | null; scan: Scan; createdAt: string; author: string | null }[];
  people: { id: string; name: string; role: string; level: number }[] | null;
  events: { id: number; type: string; data: Record<string, unknown>; createdAt: string; actor: string | null }[] | null;
};

const EVENT: Record<string, (d: Record<string, unknown>) => string> = {
  'folder.created': () => 'criou a pasta',
  'version.created': (d) => `enviou a versão ${d.version}`,
  'version.hashed': (d) => `versão ${d.version} registrada`,
  'version.infected': (d) => `versão ${d.version} bloqueada pelo antivírus (${d.signature})`,
  'file.downloaded': (d) => `baixou a versão ${d.version}`,
  'file.viewed': (d) => `visualizou a versão ${d.version}`,
  'share.viewed': (d) => `visualizou a versão ${d.version} por um link`,
  'node.renamed': (d) => `renomeou de "${d.from}" para "${d.to}"`,
  'node.moved': () => 'moveu de lugar',
  'node.trashed': () => 'enviou para a lixeira',
  'node.restored': () => 'restaurou da lixeira',
  'share.created': (d) => `criou um link ${d.password ? 'com senha' : 'sem senha'}${d.days ? `, válido por ${d.days === 1 ? '1 dia' : `${d.days} dias`}` : ', sem validade'}`,
  'share.revoked': () => 'desativou um link',
  'share.downloaded': (d) => `baixou a versão ${d.version} por um link`,
  'access.changed': () => 'alterou um acesso',
  'request.opened': (d) => `abriu o pedido "${d.title}"`,
  'request.cancelled': () => 'cancelou o pedido',
  'request.link_rotated': () => 'trocou o link do contato',
  'item.none': (d) => `informou que não houve: ${d.item}`,
  'item.accepted': (d) => `aceitou: ${d.item}`,
  'item.rejected': (d) => `devolveu: ${d.item}`,
};

export function Card({ id, onClose, onChange }: { id: string; onClose: () => void; onChange: () => Promise<void> }) {
  const [d, setD] = useState<Details | null>(null);
  const [error, setError] = useState('');
  const [viewing, setViewing] = useState<Viewable | null>(null);
  const load = useCallback(async () => {
    try { setD(await api<Details>(`/api/nodes/${id}`)); } catch (e) { setError((e as Error).message); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const pending = d?.versions.some((v) => v.scan === 'pending');
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [pending, load]);

  const act = async (fn: () => Promise<unknown>) => {
    setError('');
    try { await fn(); await load(); } catch (e) { setError((e as Error).message); }
    await onChange();
  };

  const asViewable = (v: Details['versions'][number]): Viewable => ({ id, name: d!.name, size: v.size, scan: v.scan, version: v.number });
  const current = d?.versions[0] && asViewable(d.versions[0]);

  return (
    <aside className="card" aria-label="Ficha do item">
      <button className="close" onClick={onClose}>Fechar</button>
      {error && <p role="alert" className="error">{error}</p>}
      {d && <>
        <h2>{d.name}</h2>
        <div className="actions">
          {current && canPreview(current) && <button className="primary" onClick={() => setViewing(current)}>Visualizar</button>}
          {d.kind === 'file' && (d.versions[0]?.scan === 'clean' || d.versions[0]?.scan === 'unscanned') && <FileLink id={id} scan={d.versions[0].scan} className="button">Baixar</FileLink>}
          {d.level >= 2 && <button onClick={() => {
            const name = prompt('Novo nome', d.name);
            if (name && name !== d.name) void act(() => api(`/api/nodes/${id}`, 'PATCH', { name }));
          }}>Renomear</button>}
          {d.level >= 2 && <button onClick={async () => {
            try { await api(`/api/nodes/${id}`, 'DELETE'); onClose(); await onChange(); } catch (e) { setError((e as Error).message); }
          }}>Mover para a lixeira</button>}
        </div>

        {d.level >= 3 && <ShareLinks id={id} kind={d.kind} onChange={load} />}

        {d.kind === 'file' && <section>
          <h3>Versões</h3>
          <ol className="versions">{d.versions.map((v, i) => <li key={v.id}>
            <div><FileLink id={id} version={v.number} scan={v.scan}>Versão {v.number}</FileLink> <span>{formatSize(v.size)}</span></div>
            {i > 0 && canPreview(asViewable(v)) && <button className="link" onClick={() => setViewing(asViewable(v))}>Visualizar versão {v.number}</button>}
            <p>{v.author ?? 'Pessoa removida'}, {formatDate(v.createdAt)}</p>
            {v.sha256
              ? <p className="stamp"><b>Registrado</b><code title="SHA 256 calculado no servidor">{v.sha256.match(/.{1,8}/g)!.join(' ')}</code></p>
              : null}
          </li>)}</ol>
        </section>}

        {d.people && <section>
          <h3>Quem tem acesso</h3>
          <ul className="people">{d.people.map((p) => <li key={p.id}>
            <span>{p.name}</span>
            {p.role !== 'member' ? <span className="fixed">Administra tudo</span>
              : <select aria-label={`Acesso de ${p.name}`} value={p.level}
                  onChange={(e) => act(() => api(`/api/nodes/${id}/grants`, 'PUT', { userId: p.id, level: Number(e.target.value) }))}>
                  <option value={0}>Só herdado</option><option value={1}>Pode ver</option><option value={2}>Pode editar</option><option value={3}>Pode gerenciar</option>
                </select>}
          </li>)}</ul>
          <p className="hint">Acessos dados em uma pasta valem para tudo dentro dela.</p>
        </section>}

        {d.events && <section>
          <h3>Histórico</h3>
          <ul className="events">{d.events.map((e) => <li key={e.id}><time>{formatDate(e.createdAt)}</time> <span>{e.actor ?? (e.type.startsWith('share.') ? 'Visitante' : 'Sistema:')} {EVENT[e.type]?.(e.data) ?? e.type}</span></li>)}</ul>
        </section>}
      </>}
      {viewing && <Viewer file={viewing} onClose={() => { setViewing(null); void load(); }} />}
    </aside>
  );
}
