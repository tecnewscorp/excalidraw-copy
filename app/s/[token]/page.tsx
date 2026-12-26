import type { Metadata } from 'next';
import { PRODUCT } from '../../../lib/brand.ts';
import { signupOpen } from '../../../lib/plan.ts';
import { Shared } from './Shared.tsx';

export const metadata: Metadata = { title: 'Arquivos compartilhados', robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  return <main className="page shared"><Shared token={(await params).token} /><p className="hint">Compartilhado com {PRODUCT}. {signupOpen() && <a href="/criar-conta?origem=link">Criar conta grátis</a>}</p></main>;
}
