'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { api } from './client.ts';

const TABS = [['/solicitacoes', 'Solicitações'], ['/clientes', 'Clientes'], ['/', 'Documentos'], ['/lixeira', 'Lixeira']] as const;

export function Header({ me }: { me: { name: string; org: string } }) {
  const path = usePathname();
  return (
    <header className="top">
      <strong className="brand">Acervo</strong>
      <span className="org">{me.org}</span>
      <nav>{TABS.map(([href, label]) => (
        <Link key={href} href={href} aria-current={(href === '/' ? path === '/' : path.startsWith(href)) ? 'page' : undefined}>{label}</Link>
      ))}</nav>
      <span className="who">{me.name}</span>
      <button onClick={async () => { await api('/api/session', 'DELETE').catch(() => {}); location.assign('/entrar'); }}>Sair</button>
    </header>
  );
}
