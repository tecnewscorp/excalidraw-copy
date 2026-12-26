'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { formatDay, formatPeriod } from '../../../../lib/dates.ts';
import { api, formatDate } from '../../../client.ts';
import { FileLink, type Scan } from '../../../FileLink.tsx';
import { Viewer, canPreview, type Viewable } from '../../../Viewer.tsx';
import { useLoad } from '../../../useLoad.ts';

type Item = { id: string; label: string; status: 'pending' | 'sent' | 'none' | 'rejected' | 'accepted'; note: string | null; files: { id: string; name: string; scan: Scan; size: number }[] };
type Details = {
  title: string; period: string; due: string; status: 'open' | 'done' | 'cancelled'; folderId: string; level: number; link: string | null;
  client: { id: string; name: string; contactName: string; contactEmail: string }; items: Item[];
  emails: { id: string; kind: string; status: string; at: string }[];
};
const EMAIL: Record<string, string> = { invite: 'Convite', before: 'Lembrete antes do prazo', due: 'Lembrete no dia do prazo', late2: 'Aviso de atraso', late7: 'Segundo aviso de atraso', rejected: 'Pedido de correção' };
const EMAIL_STATUS: Record<string, string> = { queued: 'programado para', sent: 'enviado em', skipped: 'dispensado, nada pendente', failed: 'não foi entregue. Confira o email do contato' };
const STATUS: Record<Item['status'], string> = { pending: 'Aguardando envio', sent: 'Recebido, falta conferir', none: 'O contato informou que não tem', rejected: 'Devolvido', accepted: 'Aceito' };

export default function Page() {
  const { id } = useParams<{ id: string }>();
  const { data: d, error, load, act } = useLoad<Details>(`/api/requests/${id}`);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [viewing, setViewing] = useState<Viewable | null>(null);
  const [copied, setCopied] = useState(false);
  const scanning = d?.items.some((i) => i.files.some((f) => f.scan === 'pending'));
  useEffect(() => {
    if (!scanning) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [scanning, load]);
  if (!d) return <main className="page">{error && <p role="alert" className="error">{error}</p>}</main>;
  const canReview = d.level >= 2 && d.status !== 'cancelled';
  const review = (item: string, status: string, note = '') => act(() => api(`/api/items/${item}`, 'PATCH', { status, note }));

  return (
    <main className="page">
      {viewing && <Viewer file={viewing} onClose={() => setViewing(null)} />}
      <h1>{d.title} de {formatPeriod(d.period)}</h1>
      <p className="lead"><Link href={`/contatos/${d.client.id}`}>{d.client.name}</Link>. Prazo {formatDay(d.due)}.{d.status === 'done' && ' Concluído.'}{d.status === 'cancelled' && ' Cancelado.'} <Link href={`/?pasta=${d.folderId}`}>Abrir pasta</Link></p>
      {error && <p role="alert" className="error">{error}</p>}

      <h2>Itens</h2>
      <ul className="rows">{d.items.map((i) => (
        <li key={i.id} className="review">
          <div>
            <strong>{i.label}</strong>
            {i.files.map((f) => <div key={f.id} className="filelist">{canPreview(f) ? <button className="crumb" onClick={() => setViewing(f)}>{f.name}</button> : <FileLink id={f.id} scan={f.scan}>{f.name}</FileLink>}</div>)}
            {i.status !== 'accepted' && <p className={i.status === 'rejected' ? 'error' : undefined}>{STATUS[i.status]}{i.note && `: ${i.note}`}</p>}
          </div>
          <div className="actions">
            {i.status === 'accepted' && <span className="accepted-mark">Aceito</span>}
            {canReview && i.status !== 'accepted' && <button className={i.status === 'sent' || i.status === 'none' ? 'primary' : undefined} onClick={() => review(i.id, 'accepted')}>{i.status === 'pending' ? 'Dispensar' : 'Aceitar'}</button>}
            {canReview && i.status !== 'pending' && i.status !== 'rejected' && <button onClick={() => setRejecting(i.id)}>Devolver</button>}
          </div>
          {rejecting === i.id && <form onSubmit={async (e) => {
            e.preventDefault();
            if (await review(i.id, 'rejected', String(new FormData(e.currentTarget).get('note')))) setRejecting(null);
          }}>
            <label htmlFor="note">O que o contato precisa corrigir?</label>
            <textarea id="note" name="note" required maxLength={500} rows={2} autoFocus />
            <div className="actions"><button className="primary">Devolver</button><button type="button" onClick={() => setRejecting(null)}>Voltar</button></div>
          </form>}
        </li>))}</ul>

      {d.link && d.status === 'open' && <>
        <h2>Link de envio</h2>
        <div className="linkbox">
          <input readOnly value={d.link} aria-label="Link de envio" onFocus={(e) => e.target.select()} />
          <button onClick={async () => { await navigator.clipboard.writeText(d.link!); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>{copied ? 'Copiado' : 'Copiar'}</button>
          <button onClick={() => { if (confirm('O link atual deixa de funcionar. Continuar?')) void act(() => api(`/api/requests/${id}/link`, 'POST')); }}>Trocar link</button>
        </div>
        <p className="hint">Quem tiver o link pode enviar arquivos por {d.client.contactName}, mas não pode baixar nada.</p>
      </>}

      <h2>Emails</h2>
      <p className="hint">Para {d.client.contactName}, {d.client.contactEmail}</p>
      <ul>{d.emails.map((e) => <li key={e.id} className={e.status === 'failed' ? 'error' : undefined}>{EMAIL[e.kind]}: {EMAIL_STATUS[e.status]}{(e.status === 'queued' || e.status === 'sent') && ` ${formatDate(e.at)}`}</li>)}</ul>

      {canReview && d.status === 'open' && <p style={{ marginTop: '2rem' }} className="actions"><button onClick={() => {
        if (confirm('O contato perde o acesso ao link e os lembretes param. Os arquivos recebidos continuam na pasta.')) void act(() => api(`/api/requests/${id}/cancel`, 'POST'));
      }}>Cancelar pedido</button></p>}
    </main>
  );
}
