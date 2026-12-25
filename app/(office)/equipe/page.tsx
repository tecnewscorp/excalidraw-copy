'use client';
import { useState } from 'react';
import { formatDay } from '../../../lib/dates.ts';
import { api } from '../../client.ts';
import { useLoad } from '../../useLoad.ts';

type Role = 'owner' | 'admin' | 'member';
type Team = {
  me: string; role: Role; members: { id: string; name: string; email: string; role: Role }[];
  invites: { id: string; name: string; email: string; role: Role; expiresAt: string; expired: boolean }[];
};
const ROLE: Record<Role, string> = { owner: 'Titular da conta', admin: 'Administra', member: 'Equipe' };

function RoleOptions({ canOwn }: { canOwn: boolean }) {
  return <>{(Object.keys(ROLE) as Role[]).filter((r) => canOwn || r !== 'owner').map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}</>;
}

export default function Page() {
  const { data: d, error, act } = useLoad<Team>('/api/team');
  const [adding, setAdding] = useState(false);
  const isOwner = d?.role === 'owner';
  const send = (i: { name: string; email: string; role: string }) => act(() => api('/api/team/invites', 'POST', i));
  return (
    <main className="page">
      <div className="bar"><h1>Equipe</h1>{d && !adding && <button className="primary" onClick={() => setAdding(true)}>Convidar pessoa</button>}</div>
      {error && <p role="alert" className="error">{error}</p>}
      {d && adding && <form className="form" onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        if (await send({ name: String(f.get('name')), email: String(f.get('email')), role: String(f.get('role')) })) setAdding(false);
      }}>
        <div className="pair">
          <label>Nome<input name="name" required maxLength={120} autoFocus /></label>
          <label>Email<input name="email" type="email" required maxLength={254} /></label>
        </div>
        <label>Papel<select name="role" defaultValue="member"><RoleOptions canOwn={isOwner} /></select>
          <span className="hint">Equipe só vê as pastas compartilhadas com ela. Quem administra vê tudo e gerencia pessoas.</span></label>
        <div className="actions"><button className="primary">Enviar convite</button><button type="button" onClick={() => setAdding(false)}>Voltar</button></div>
      </form>}
      {d && <ul className="rows">{d.members.map((m) => (
        <li key={m.id} className="review">
          <div><strong>{m.name}</strong>{m.id === d.me && ' (você)'}<p>{m.email}</p></div>
          <div className="actions">
            {m.role === 'owner' && !isOwner ? <span className="fixed">{ROLE.owner}</span>
              : <select aria-label={`Papel de ${m.name}`} value={m.role} onChange={(e) => act(() => api(`/api/team/members/${m.id}`, 'PATCH', { role: e.target.value }))}><RoleOptions canOwn={isOwner} /></select>}
            {m.id !== d.me && (m.role !== 'owner' || isOwner) && <button onClick={() => {
              if (confirm(`${m.name} perde o acesso agora. O que já enviou continua no acervo. Continuar?`)) void act(() => api(`/api/team/members/${m.id}`, 'DELETE'));
            }}>Remover</button>}
          </div>
        </li>))}</ul>}
      {d && d.invites.length > 0 && <><h2>Convites em aberto</h2><ul className="rows">{d.invites.map((i) => (
        <li key={i.id} className="review">
          <div><strong>{i.name}</strong><p>{i.email}, {ROLE[i.role].toLowerCase()}. {i.expired ? 'Venceu' : 'Vale até'} {i.expired ? '' : formatDay(i.expiresAt)}</p></div>
          <div className="actions"><button onClick={() => send(i)}>Reenviar</button><button onClick={() => act(() => api(`/api/team/invites/${i.id}`, 'DELETE'))}>Cancelar</button></div>
        </li>))}</ul></>}
    </main>
  );
}
