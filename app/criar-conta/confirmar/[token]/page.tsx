import type { Metadata } from 'next';
import { ConfirmButton } from '../../../ConfirmButton.tsx';

export const metadata: Metadata = { title: 'Confirmar conta', robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  return <main className="login"><h1>Tudo certo</h1><p>Confirme para criar sua conta e entrar neste aparelho.</p><ConfirmButton url="/api/signup/confirm" token={(await params).token} label="Criar conta e entrar" /></main>;
}
