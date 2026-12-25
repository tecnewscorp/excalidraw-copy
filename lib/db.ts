import pg from 'pg';
import { AppError } from './errors.ts';

pg.types.setTypeParser(pg.types.builtins.INT8, Number);

const store = globalThis as { __acervoPool?: pg.Pool };
export const pool = (store.__acervoPool ??= new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 }));

export type Session = { userId: string; orgId: string };
export type Role = 'owner' | 'admin' | 'member';
export type Tx = { q: pg.PoolClient['query']; session: Session; role: Role };

/** Única porta para dados de cliente: abre transação com o contexto que a RLS exige. */
export async function withTenant<T>(session: Session, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let broken: Error | undefined;
  try {
    await client.query('begin');
    await client.query("select set_config('app.org_id', $1, true), set_config('app.user_id', $2, true)", [session.orgId, session.userId]);
    const { rows } = await client.query('select role from memberships where user_id = $1', [session.userId]);
    if (!rows[0]) throw new AppError(401, 'Sua sessão não é mais válida. Entre novamente.');
    const result = await fn({ q: client.query.bind(client) as Tx['q'], session, role: rows[0].role });
    await client.query('commit');
    return result;
  } catch (e) {
    await client.query('rollback').catch((err: Error) => { broken = err; });
    throw e;
  } finally {
    client.release(broken);
  }
}

export const isUniqueViolation = (e: unknown) => (e as { code?: string })?.code === '23505';

export async function record(tx: Tx, type: string, nodeId: string | null, data: object = {}) {
  await tx.q('insert into events (org_id, actor_id, node_id, type, data) values ($1, $2, $3, $4, $5)',
    [tx.session.orgId, tx.session.userId, nodeId, type, data]);
}
