'use client';
import Link from 'next/link';
import { RequestTable, type Summary } from '../../RequestTable.tsx';
import { useLoad } from '../../useLoad.ts';

export default function Page() {
  const { data, error } = useLoad<{ requests: Summary[] }>('/api/requests');
  const all = data?.requests ?? [];
  const open = all.filter((r) => r.status === 'open');
  const groups = [
    ['Para conferir', open.filter((r) => r.review > 0)],
    ['Em atraso', open.filter((r) => !r.review && r.late)],
    ['Aguardando o cliente', open.filter((r) => !r.review && !r.late)],
    ['Concluídas nos últimos 30 dias', all.filter((r) => r.status === 'done')],
  ] as const;
  return (
    <main className="page">
      <h1>Solicitações</h1>
      {error && <p role="alert" className="error">{error}</p>}
      {data && !all.length && <p className="empty">Nenhuma solicitação ainda. Abra um <Link href="/clientes">cliente</Link> para pedir os primeiros documentos.</p>}
      {groups.map(([name, rows]) => rows.length > 0 && <section key={name}><h2>{name}</h2><RequestTable rows={rows} /></section>)}
    </main>
  );
}
