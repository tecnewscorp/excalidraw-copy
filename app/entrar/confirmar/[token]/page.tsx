import { PRODUCT } from '../../../../lib/brand.ts';
import type { Metadata } from 'next';
import { ConfirmButton } from '../../../ConfirmButton.tsx';

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <main className="login"><h1>{PRODUCT}</h1><p>Confirme para entrar neste aparelho.</p><ConfirmButton url="/api/session/confirm" token={token} label="Entrar" /></main>;
}
