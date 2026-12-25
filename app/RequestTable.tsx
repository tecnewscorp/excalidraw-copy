import Link from 'next/link';
import { formatDay, formatPeriod } from '../lib/dates.ts';

export type Summary = { id: string; title: string; period: string; due: string; status: 'open' | 'done' | 'cancelled'; client: string; clientId: string; late: boolean; total: number; accepted: number; review: number };

const state = (r: Summary) => {
  if (r.status === 'done') return 'Concluída';
  if (r.status === 'cancelled') return 'Cancelada';
  if (r.review) return `${r.review} para conferir`;
  const missing = r.total - r.accepted;
  return missing === 1 ? 'Falta 1' : `Faltam ${missing}`;
};

export function RequestTable({ rows, showClient = true }: { rows: Summary[]; showClient?: boolean }) {
  return (
    <table>
      <thead><tr><th>{showClient ? 'Cliente' : 'Solicitação'}</th><th>Documentos</th><th className="wide">Prazo</th></tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.id}>
          <td>
            <Link className="strong" href={`/solicitacoes/${r.id}`}>{showClient ? r.client : r.title}</Link>
            <span className="sub">{showClient && `${r.title}, `}{formatPeriod(r.period)}</span>
          </td>
          <td>
            <span className="slots" aria-hidden>{Array.from({ length: r.total }, (_, i) => <i key={i} className={i < r.accepted ? 'accepted' : i < r.accepted + r.review ? 'review' : ''} />)}</span>
            <span className="sub">{state(r)}</span>
          </td>
          <td className="wide">{r.late ? <span className="late">Venceu em {formatDay(r.due)}</span> : formatDay(r.due)}</td>
        </tr>))}</tbody>
    </table>
  );
}
