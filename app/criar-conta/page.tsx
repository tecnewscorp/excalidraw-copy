import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { PRODUCT } from '../../lib/brand.ts';
import { signupOpen } from '../../lib/plan.ts';
import { Signup } from './Signup.tsx';

export const metadata: Metadata = { title: `Criar conta no ${PRODUCT}` };

export default async function Page({ searchParams }: { searchParams: Promise<{ origem?: string }> }) {
  const source = (await searchParams).origem === 'link' ? 'share' : 'direct';
  if (!signupOpen()) redirect('/entrar');
  return <main className="login"><h1>Criar conta</h1><p>2 GB grátis para guardar, organizar e compartilhar arquivos no {PRODUCT}.</p><Signup source={source} /></main>;
}
