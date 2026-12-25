'use client';
import { useRef, useState } from 'react';
import { formatDay, formatPeriod } from '../../../lib/dates.ts';
import { api, sendFile } from '../../client.ts';

type Item = { id: string; label: string; status: 'pending' | 'sent' | 'none' | 'rejected' | 'accepted'; note: string | null; files: string[] };
export type PortalData = { title: string; period: string; due: string; status: 'open' | 'done'; office: string; client: string; contactName: string; items: Item[] };

function ItemBox({ item, base, open, refresh }: { item: Item; base: string; open: boolean; refresh: () => Promise<void> }) {
  const [sending, setSending] = useState<{ name: string; ratio: number } | null>(null);
  const [error, setError] = useState('');
  const [dropping, setDropping] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const missing = item.status === 'pending' || item.status === 'rejected';
  const canSend = open && item.status !== 'accepted' && !sending;

  const send = async (files: File[]) => {
    setError('');
    try {
      for (const file of files) {
        setSending({ name: file.name, ratio: 0 });
        await sendFile(file, { begin: `${base}/items/${item.id}/uploads`, base: `${base}/uploads` }, (ratio) => setSending({ name: file.name, ratio }));
      }
    } catch (e) { setError((e as Error).message); }
    setSending(null);
    await refresh();
    // O antivírus roda depois do envio: mostra um eventual bloqueio sem precisar recarregar.
    for (const seconds of [5, 20]) setTimeout(() => void refresh(), seconds * 1000);
  };

  return (
    <li className={dropping ? 'item-box dropping' : 'item-box'}
      onDragOver={(e) => { if (canSend) { e.preventDefault(); setDropping(true); } }}
      onDragLeave={() => setDropping(false)}
      onDrop={(e) => { e.preventDefault(); setDropping(false); if (canSend && e.dataTransfer.files.length) void send([...e.dataTransfer.files]); }}>
      <h2>{item.label}</h2>
      {item.status === 'rejected' && <p className="error">Precisa corrigir: {item.note}</p>}
      {item.files.length > 0 && <ul className="files-sent">{item.files.map((f) => <li key={f}>{f}</li>)}</ul>}
      {item.status === 'sent' && <p>Recebido. O escritório vai conferir.</p>}
      {item.status === 'none' && <p>Você informou que não houve neste mês.</p>}
      {item.status === 'accepted' && <p className="done">Conferido</p>}
      {error && <p role="alert" className="error">{error}</p>}
      {sending && <div><p>Enviando {sending.name}</p><progress value={sending.ratio} aria-label={`Enviando ${sending.name}`} /></div>}
      {canSend && <div className="actions">
        <button className={missing ? 'primary' : undefined} onClick={() => input.current?.click()}>{missing ? 'Enviar arquivo ou foto' : 'Enviar mais um arquivo'}</button>
        {missing && <button onClick={async () => { setError(''); try { await api(`${base}/items/${item.id}/none`, 'POST'); } catch (e) { setError((e as Error).message); } await refresh(); }}>Não houve neste mês</button>}
        <input ref={input} type="file" multiple hidden aria-label={`Arquivos de ${item.label}`} onChange={(e) => { const f = [...e.target.files!]; e.target.value = ''; if (f.length) void send(f); }} />
      </div>}
    </li>
  );
}

export function Portal({ token, initial }: { token: string; initial: PortalData }) {
  const [d, setD] = useState(initial);
  const base = `/api/portal/${token}`;
  // Falha ao atualizar mantém a última tela: o próximo envio mostra o erro, se houver.
  const refresh = async () => { await api<PortalData>(base).then(setD, () => {}); };
  const missing = d.items.filter((i) => i.status === 'pending' || i.status === 'rejected').length;
  const first = d.contactName.split(' ')[0];
  return (
    <main className="portal">
      <p className="office-name">{d.office}</p>
      <h1>{missing && d.status === 'open' ? `${first}, ${missing === 1 ? 'falta 1 documento' : `faltam ${missing} documentos`}` : `Tudo certo, ${first}`}</h1>
      <p className="lead" aria-live="polite">
        {d.title} de {formatPeriod(d.period)}, {d.client}. {d.status === 'done' ? 'Conferência concluída.' : missing ? `Envie até ${formatDay(d.due)}.` : 'Avisaremos por email se algo precisar de correção.'}
      </p>
      <ul>{d.items.map((i) => <ItemBox key={i.id} item={i} base={base} open={d.status === 'open'} refresh={refresh} />)}</ul>
    </main>
  );
}
