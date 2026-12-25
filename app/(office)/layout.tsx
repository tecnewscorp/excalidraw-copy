import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { withTenant, type Role } from '../../lib/db.ts';
import { AppError } from '../../lib/errors.ts';
import { COOKIE, readSession, sessionOrgs } from '../../lib/session.ts';
import { Header } from '../Header.tsx';

export default async function OfficeLayout({ children }: { children: ReactNode }) {
  const token = (await cookies()).get(COOKIE)?.value;
  const session = await readSession(token);
  const me = session && await withTenant(session, async (tx) => {
    const { rows } = await tx.q('select name from users where id = $1', [session.userId]);
    return { name: rows[0].name as string, role: tx.role as Role, orgId: session.orgId };
  }).catch((e) => { if (e instanceof AppError) return null; throw e; });
  if (!me) redirect('/entrar');
  return <div className="office"><Header me={me} orgs={await sessionOrgs(token!)} />{children}</div>;
}
