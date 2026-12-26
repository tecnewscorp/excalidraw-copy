'use client';
import { useEffect, useRef, useState } from 'react';
import { api } from './client.ts';

type Place = { items: { id: string; kind: string; name: string }[]; path: { id: string; name: string }[]; level: number; publicLink: boolean };
export type Moving = { items: { id: string; name: string }[]; from: string | null };

/** Escolhe a pasta de destino navegando só por pastas. */
export function MoveDialog({ moving, onMove, onClose }: { moving: Moving; onMove: (to: string | null, name: string) => Promise<void>; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [at, setAt] = useState<string | null>(moving.from);
  const [place, setPlace] = useState<Place | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const what = moving.items.length === 1 ? `"${moving.items[0]!.name}"` : `${moving.items.length} itens`;

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let live = true;
    api<Place>(`/api/nodes${at ? `?parent=${at}` : ''}`)
      .then((r) => { if (live) setPlace(r); }, (e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [at]);
  const go = (id: string | null) => { if (id === at) return; setError(''); setPlace(null); setAt(id); };

  const folders = place?.items.filter((i) => i.kind === 'folder') ?? [];
  const here = place?.path.at(-1)?.name ?? 'Arquivos';
  const same = at === moving.from;
  const allowed = (place?.level ?? 0) >= 2;
  return (
    <dialog ref={dialog} className="mover" aria-label={`Mover ${what}`} onClose={onClose}>
      <h2>Mover {what}</h2>
      <p className="path">
        {place?.path.length ? <button className="crumb" onClick={() => go(null)}>Arquivos</button> : <b>Arquivos</b>}
        {place?.path.map((p, i, all) => <span key={p.id}><span className="sep" aria-hidden>/</span>{i === all.length - 1 ? <b>{p.name}</b> : <button className="crumb" onClick={() => go(p.id)}>{p.name}</button>}</span>)}
      </p>
      <ul>{folders.map((f) => <li key={f.id}>
        <button className="item folder" disabled={moving.items.some((m) => m.id === f.id)} onClick={() => go(f.id)}><span>{f.name}</span></button>
      </li>)}
        {place && !folders.length && <li className="hint">Nenhuma pasta aqui dentro.</li>}
      </ul>
      {error && <p role="alert" className="error">{error}</p>}
      {place?.publicLink && !same && <p className="warn">Esta pasta tem um link público ativo. Quem tem o link também verá o que você mover.</p>}
      <p className="hint">Quem tem acesso à pasta de destino passa a ver o que você mover.</p>
      <div className="actions">
        <button className="primary" disabled={!place || same || !allowed || busy} onClick={async () => {
          setBusy(true); setError('');
          try { await onMove(at, here); dialog.current?.close(); } catch (e) { setError((e as Error).message); setBusy(false); }
        }}>{!place ? 'Abrindo' : same ? 'Já está nesta pasta' : !allowed ? 'Escolha uma pasta' : `Mover para ${here}`}</button>
        <button onClick={() => dialog.current?.close()}>Cancelar</button>
      </div>
    </dialog>
  );
}
