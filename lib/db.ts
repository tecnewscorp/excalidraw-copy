import pg from 'pg';
import { AppError } from './errors.ts';
import './pgtypes.ts';
import { portalSignatureMatches, readPortalToken } from './portal-token.ts';

const store = globalThis as { __acervoPool?: pg.Pool };
export const pool = (store.__acervoPool ??= new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 }));

export type Session = { userId: string; orgId: string };
export type Role = 'owner' | 'admin' | 'member';
export type Tx = { q: pg.PoolClient['query']; session: Session; role: Role };
export type PortalTx = { q: pg.PoolClient['query']; orgId: string; requestId: string };

async function transaction<T>(fn: (q: pg.PoolClient['query']) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let broken: Error | undefined;
  try {
    await client.query('begin');
    const result = await fn(client.query.bind(client) as pg.PoolClient['query']);
    await client.query('commit');
    return result;
  } catch (e) {
    await client.query('rollback').catch((err: Error) => { broken = err; });
    throw e;
  } finally {
    client.release(broken);
  }
}

/** Porta da equipe: abre transação com o contexto que a RLS exige. */
export const withTenant = <T>(session: Session, fn: (tx: Tx) => Promise<T>) => transaction(async (q) => {
  await q("select set_config('app.org_id', $1, true), set_config('app.user_id', $2, true)", [session.orgId, session.userId]);
  const { rows } = await q('select role from memberships where user_id = $1', [session.userId]);
  if (!rows[0]) throw new AppError(401, 'Sua sessão não é mais válida. Entre novamente.');
  return fn({ q, session, role: rows[0].role });
});

/** Porta do cliente externo: papel do banco que só enxerga a solicitação do link. */
export const withPortal = <T>(token: string, fn: (tx: PortalTx) => Promise<T>) => transaction(async (q) => {
  const gone = new AppError(404, 'Este link não está mais disponível. Peça um novo ao escritório.');
  const parsed = readPortalToken(token);
  if (!parsed) throw gone;
  const { rows } = await q('select org_id, link_version from portal_lookup($1)', [parsed.requestId]);
  if (!rows[0] || !portalSignatureMatches(parsed, rows[0].link_version)) throw gone;
  await q("select set_config('app.org_id', $1, true), set_config('app.request_id', $2, true)", [rows[0].org_id, parsed.requestId]);
  await q('set local role acervo_portal');
  return fn({ q, orgId: rows[0].org_id, requestId: parsed.requestId });
});

export const isUniqueViolation = (e: unknown) => (e as { code?: string })?.code === '23505';

export async function record(tx: Tx, type: string, nodeId: string | null, data: object = {}) {
  await tx.q('insert into events (org_id, actor_id, node_id, type, data) values ($1, $2, $3, $4, $5)',
    [tx.session.orgId, tx.session.userId, nodeId, type, data]);
}
