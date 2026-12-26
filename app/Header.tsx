'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { PRODUCT } from '../lib/brand.ts';
import { api } from './client.ts';

const TABS = [['/', 'Arquivos'], ['/pedidos', 'Pedidos'], ['/contatos', 'Contatos'], ['/lixeira', 'Lixeira']] as const;

export function Header({ me, orgs }: { me: { name: string; role: string; orgId: string }; orgs: { id: string; name: string }[] }) {
  const path = usePathname();
  return (
    <header className="top">
      <strong className="brand">{PRODUCT}</strong>
      {orgs.length > 1
        ? <select className="org-switch" aria-label="Organização" value={me.orgId} onChange={async (e) => { await api('/api/session', 'PUT', { orgId: e.target.value }).catch(() => {}); location.assign('/'); }}>
            {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
        : <span className="org">{orgs[0]?.name}</span>}
      <nav>{TABS.map(([href, label]) => (
        <Link key={href} href={href} aria-current={(href === '/' ? path === '/' : path.startsWith(href)) ? 'page' : undefined}>{label}</Link>
      ))}</nav>
      {me.role !== 'member' && <Link className="team" href="/equipe" aria-current={path === '/equipe' ? 'page' : undefined}>Equipe</Link>}
      {me.role !== 'member' && <Link className="team" href="/plano" aria-current={path === '/plano' ? 'page' : undefined}>Plano</Link>}
      <span className="who">{me.name}</span>
      <button onClick={async () => { await api('/api/session', 'DELETE').catch(() => {}); location.assign('/entrar'); }}>Sair</button>
    </header>
  );
}
