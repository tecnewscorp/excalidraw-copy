import type { Metadata } from 'next';
import { inviteInfo } from '../../../lib/session.ts';
import { ConfirmButton } from '../../ConfirmButton.tsx';

export const metadata: Metadata = { title: 'Convite', robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const invite = await inviteInfo(token);
  if (!invite) return <main className="login"><h1>Este convite não vale mais</h1><p>Peça outro a quem convidou você. Se já aceitou, <a href="/entrar">entre com seu email</a>.</p></main>;
  return <main className="login"><h1>{invite.org}</h1><p>{invite.name}, você vai entrar na equipe com o email <b>{invite.email}</b>.</p><ConfirmButton url="/api/invites/accept" token={token} label="Entrar na equipe" /></main>;
}
