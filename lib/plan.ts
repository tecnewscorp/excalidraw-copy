import { AppError, conflict } from './errors.ts';
import type { Query } from './pgtypes.ts';

/** Limites provisórios do plano grátis. O plano pilot não tem limites. */
export const FREE = { space: 2 * 1024 ** 3, emailsPerDay: 50 };

export const signupOpen = () => process.env.SIGNUP !== 'closed';

const isFree = async (q: Query, orgId: string) =>
  (await q<{ plan: string }>('select plan from organizations where id = $1', [orgId])).rows[0]?.plan === 'free';
const used = async (q: Query) => Number((await q<{ used: number }>('select org_used() as used', [])).rows[0]!.used);

export const spaceOf = async (q: Query, orgId: string) =>
  (await isFree(q, orgId)) ? { used: await used(q), limit: FREE.space } : null;

/** Chamado antes de abrir um envio novo. A trava impede que dois envios simultâneos usem o mesmo espaço. */
export async function requireSpace(q: Query, orgId: string, size: number, external: boolean) {
  if (!(await isFree(q, orgId))) return;
  await q("select pg_advisory_xact_lock(hashtextextended('space:' || $1, 0))", [orgId]);
  if (await used(q) + size <= FREE.space) return;
  throw new AppError(413, external
    ? 'Quem pediu está sem espaço para receber este arquivo. Avise a pessoa.'
    : 'Não há espaço para este arquivo no plano grátis, que tem 2 GB. Para liberar espaço, exclua versões antigas ou esvazie a lixeira.');
}

/** Evita que contas grátis usem convites e pedidos para disparar emails em massa. */
export async function requireEmails(q: Query, orgId: string) {
  if (!(await isFree(q, orgId))) return;
  const { rows } = await q<{ n: number }>("select count(*) as n from emails where org_id = $1 and created_at > now() - interval '1 day'", [orgId]);
  if (Number(rows[0]!.n) >= FREE.emailsPerDay) throw conflict('O plano grátis envia até 50 emails por dia. Tente de novo amanhã.');
}
