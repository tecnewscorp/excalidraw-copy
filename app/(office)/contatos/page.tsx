'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '../../client.ts';
import { ContactFields } from '../../ContactFields.tsx';
import { useLoad } from '../../useLoad.ts';

type Data = { canCreate: boolean; clients: { id: string; name: string; contactName: string; contactEmail: string; open: number; routines: number }[] };

export default function Page() {
  const { data, error, act } = useLoad<Data>('/api/clients');
  const [adding, setAdding] = useState(false);
  const router = useRouter();
  return (
    <main className="page">
      <div className="bar"><h1>Contatos</h1>{data?.canCreate && !adding && <button className="primary" onClick={() => setAdding(true)}>Adicionar contato</button>}</div>
      {error && <p role="alert" className="error">{error}</p>}
      {adding && <form className="form" onSubmit={(e) => {
        e.preventDefault();
        const body = Object.fromEntries(new FormData(e.currentTarget));
        void act(async () => { const { id } = await api<{ id: string }>('/api/clients', 'POST', body); router.push(`/contatos/${id}`); });
      }}>
        <label>Nome da empresa ou pessoa<input name="name" required maxLength={255} autoFocus /></label>
        <ContactFields />
        <div className="actions"><button className="primary">Adicionar contato</button><button type="button" onClick={() => setAdding(false)}>Voltar</button></div>
      </form>}
      {data && !data.clients.length && !adding && <p className="empty">{data.canCreate ? 'Adicione um contato para pedir arquivos a ele. Cada contato ganha uma pasta.' : 'Nenhum contato foi compartilhado com você ainda.'}</p>}
      {data && data.clients.length > 0 && !adding && <table>
        <thead><tr><th>Contato</th><th className="wide">Pedidos mensais</th><th>Pedidos abertos</th></tr></thead>
        <tbody>{data.clients.map((c) => <tr key={c.id}>
          <td><Link className="strong" href={`/contatos/${c.id}`}>{c.name}</Link><span className="sub">{c.contactName}, {c.contactEmail}</span></td>
          <td className="wide">{c.routines}</td><td>{c.open}</td>
        </tr>)}</tbody>
      </table>}
    </main>
  );
}
