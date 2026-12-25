'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { CHECKLISTS } from '../../../../lib/checklists.ts';
import { formatDay, formatPeriod } from '../../../../lib/dates.ts';
import { api } from '../../../client.ts';
import { ContactFields } from '../../../ContactFields.tsx';
import { RequestTable, type Summary } from '../../../RequestTable.tsx';
import { useLoad } from '../../../useLoad.ts';

type Details = {
  name: string; level: number; folderId: string; taxId: string; contactName: string; contactEmail: string; requests: Summary[];
  routines: { id: string; title: string; items: string[]; dueDay: number; active: boolean; nextOpens: string }[];
};

function months() {
  const now = new Date();
  return Array.from({ length: 13 }, (_, i) => new Date(Date.UTC(now.getFullYear(), now.getMonth() - i, 1)).toISOString().slice(0, 7));
}

function AskForm({ onSubmit, onBack }: { onSubmit: (path: string, body: object) => void; onBack: () => void }) {
  const [monthly, setMonthly] = useState(true);
  const [title, setTitle] = useState(CHECKLISTS[0]!.title);
  const [items, setItems] = useState(CHECKLISTS[0]!.items.join('\n'));
  return (
    <form className="form" onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const base = { title, items: items.split('\n') };
      if (monthly) onSubmit('routines', { ...base, dueDay: Number(f.get('dueDay')) });
      else onSubmit('requests', { ...base, period: f.get('period'), due: f.get('due') });
    }}>
      <label>Começar por um modelo
        <select onChange={(e) => { const m = CHECKLISTS[Number(e.target.value)]!; setTitle(m.title); setItems(m.items.join('\n')); }}>
          {CHECKLISTS.map((m, i) => <option key={m.title} value={i}>{m.title}</option>)}
        </select></label>
      <label>Nome da solicitação<input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={120} /></label>
      <label>Documentos, um por linha<textarea rows={7} value={items} onChange={(e) => setItems(e.target.value)} required /></label>
      <fieldset><legend>Quando pedir</legend>
        <label><input type="radio" name="when" checked={monthly} onChange={() => setMonthly(true)} />Todo mês</label>
        <label><input type="radio" name="when" checked={!monthly} onChange={() => setMonthly(false)} />Só uma vez</label>
      </fieldset>
      {monthly
        ? <label>Dia do prazo<select name="dueDay" defaultValue={5}>{Array.from({ length: 28 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select>
            <span className="hint">No dia 1 o cliente recebe o pedido do mês anterior. Os lembretes saem sozinhos.</span></label>
        : <div className="pair">
            <label>Mês dos documentos<select name="period" defaultValue={months()[1]}>{months().map((m) => <option key={m} value={m}>{formatPeriod(`${m}-01`)}</option>)}</select></label>
            <label>Prazo<input type="date" name="due" required /></label>
          </div>}
      <div className="actions"><button className="primary">{monthly ? 'Criar rotina mensal' : 'Enviar solicitação'}</button><button type="button" onClick={onBack}>Voltar</button></div>
    </form>
  );
}

export default function Page() {
  const { id } = useParams<{ id: string }>();
  const { data: d, error, act } = useLoad<Details>(`/api/clients/${id}`);
  const [form, setForm] = useState<'ask' | 'contact' | null>(null);
  if (!d) return <main className="page">{error && <p role="alert" className="error">{error}</p>}</main>;
  const canEdit = d.level >= 2;
  return (
    <main className="page">
      <div className="bar"><h1>{d.name}</h1>
        {canEdit && !form && <div className="actions"><button onClick={() => setForm('contact')}>Editar contato</button><button className="primary" onClick={() => setForm('ask')}>Pedir documentos</button></div>}
      </div>
      <p className="lead">{d.contactName}, {d.contactEmail}. <Link href={`/?pasta=${d.folderId}`}>Abrir pasta</Link></p>
      {error && <p role="alert" className="error">{error}</p>}
      {form === 'ask' && <><h2>Pedir documentos</h2><AskForm onBack={() => setForm(null)} onSubmit={async (path, body) => { if (await act(() => api(`/api/clients/${id}/${path}`, 'POST', body))) setForm(null); }} /></>}
      {form === 'contact' && <><h2>Editar contato</h2><form className="form" onSubmit={async (e) => {
        e.preventDefault();
        const body = Object.fromEntries(new FormData(e.currentTarget));
        if (await act(() => api(`/api/clients/${id}`, 'PATCH', body))) setForm(null);
      }}><ContactFields value={d} /><div className="actions"><button className="primary">Salvar contato</button><button type="button" onClick={() => setForm(null)}>Voltar</button></div></form></>}

      {d.routines.length > 0 && <><h2>Rotinas mensais</h2>
        <ul className="rows">{d.routines.map((r) => <li key={r.id} className="review">
          <div><strong>{r.title}</strong><p>{r.items.length === 1 ? '1 documento' : `${r.items.length} documentos`}, prazo no dia {r.dueDay}. {r.active ? `Próximo pedido em ${formatDay(r.nextOpens)}.` : 'Pausada.'}</p></div>
          {canEdit && <div className="actions"><button onClick={() => act(() => api(`/api/routines/${r.id}`, 'PATCH', { active: !r.active }))}>{r.active ? 'Pausar' : 'Reativar'}</button></div>}
        </li>)}</ul></>}
      <h2>Solicitações</h2>
      {d.requests.length ? <RequestTable rows={d.requests} showClient={false} /> : <p className="lead">Nenhuma até agora.</p>}
    </main>
  );
}
