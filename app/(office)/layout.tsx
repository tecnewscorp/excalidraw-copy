import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { withTenant } from '../../lib/db.ts';
import { AppError } from '../../lib/errors.ts';
import { COOKIE, unseal } from '../../lib/session.ts';
import { Header } from '../Header.tsx';

export default async function OfficeLayout({ children }: { children: ReactNode }) {
  const session = unseal((await cookies()).get(COOKIE)?.value);
  const me = session && await withTenant(session, async (tx) => {
    const { rows } = await tx.q('select u.name, o.name as org from users u, organizations o where u.id = $1', [session.userId]);
    return rows[0] as { name: string; org: string };
  }).catch((e) => { if (e instanceof AppError) return null; throw e; });
  if (!me) redirect('/entrar');
  return <div className="office"><Header me={me} />{children}</div>;
}
