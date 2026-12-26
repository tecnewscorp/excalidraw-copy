'use client';
import { useState } from 'react';
import { FileLink, type Scan } from '../../FileLink.tsx';
import { Viewer, canPreview } from '../../Viewer.tsx';
import { api, formatDate, formatSize } from '../../client.ts';
import { useLoad } from '../../useLoad.ts';

type Item = { id: string; kind: 'folder' | 'file'; name: string; updatedAt: string; size: number | null; scan: Scan | null };
type View = { locked: true } | { locked: false; org: string; expiresAt: string | null; kind: 'folder' | 'file'; path: { id: string; name: string }[]; items: Item[] };

export function Shared({ token }: { token: string }) {
  const base = `/api/share/${token}`;
  const [folder, setFolder] = useState<string | null>(null);
  const [viewing, setViewing] = useState<Item | null>(null);
  const { data: d, error, act } = useLoad<View>(folder ? `${base}?folder=${folder}` : base);
  const alert = error && <p role="alert" className="error">{error}</p>;
  if (!d) return alert || null;
  if (d.locked) return <>
    <h1>Este link é protegido por senha</h1>
    <p className="lead">Peça a senha a quem enviou o link.</p>
    <form className="form" onSubmit={(e) => {
      e.preventDefault();
      const password = String(new FormData(e.currentTarget).get('password'));
      void act(() => api(base, 'POST', { password }));
    }}>
      <label>Senha<input name="password" type="password" required maxLength={128} autoComplete="off" autoFocus /></label>
      {alert}
      <div className="actions"><button className="primary">Abrir</button></div>
    </form>
  </>;
  return <>
    <p className="lead">{d.org} compartilhou com você{d.expiresAt && `. Disponível até ${formatDate(d.expiresAt)}`}</p>
    <h1>{d.path.map((p, i, all) => <span key={p.id}>{i > 0 && <span className="sep" aria-hidden>/</span>}
      {i === all.length - 1 ? p.name : <button className="crumb" onClick={() => setFolder(p.id)}>{p.name}</button>}</span>)}</h1>
    {alert}
    {!d.items.length ? <p className="empty">Esta pasta está vazia.</p> : <table>
      <thead><tr><th>Nome</th><th className="wide">Alterado</th><th className="wide num">Tamanho</th><th><span className="sr">Ações</span></th></tr></thead>
      <tbody>{d.items.map((i) => <tr key={i.id}>
        <td>{i.kind === 'folder'
          ? <button className="item folder" onClick={() => setFolder(i.id)}><span>{i.name}</span></button>
          : canPreview(i) ? <button className="item file" onClick={() => setViewing(i)}><span>{i.name}</span></button>
          : <span className="button item file"><span>{i.name}</span></span>}</td>
        <td className="wide">{formatDate(i.updatedAt)}</td>
        <td className="wide num">{i.size === null ? '' : formatSize(i.size)}</td>
        <td className="row-actions">{i.kind === 'file' && i.scan && <FileLink id={i.id} scan={i.scan} base={`${base}/nodes`} className="button">Baixar</FileLink>}</td>
      </tr>)}</tbody>
    </table>}
    {viewing && <Viewer file={viewing} base={`${base}/nodes`} onClose={() => setViewing(null)} />}
  </>;
}
