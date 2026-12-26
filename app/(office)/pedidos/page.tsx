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
    ['Aguardando envio', open.filter((r) => !r.review && !r.late)],
    ['Concluídos nos últimos 30 dias', all.filter((r) => r.status === 'done')],
  ] as const;
  return (
    <main className="page">
      <h1>Pedidos</h1>
      {error && <p role="alert" className="error">{error}</p>}
      {data && !all.length && <p className="empty">Nenhum pedido ainda. Escolha um <Link href="/contatos">contato</Link> e peça arquivos: ele envia por um link, sem criar conta.</p>}
      {groups.map(([name, rows]) => rows.length > 0 && <section key={name}><h2>{name}</h2><RequestTable rows={rows} /></section>)}
    </main>
  );
}
