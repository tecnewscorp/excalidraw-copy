import { createHash, randomBytes } from 'node:crypto';
import { pool, type Session } from './db.ts';
import { AppError, invalid } from './errors.ts';
import { verifiedId } from './signed-link.ts';

export const COOKIE = 'acervo_session';
const MAX_AGE = 14 * 24 * 60 * 60;
const digest = (token: string) => createHash('sha256').update(token).digest('hex');

export const sessionCookie = (token: string) =>
  `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? MAX_AGE : 0}${process.env.APP_ORIGIN?.startsWith('https:') ? '; Secure' : ''}`;

export async function readSession(token: string | undefined): Promise<Session | null> {
  if (!token) return null;
  const { rows } = await pool.query('select user_id as "userId", org_id as "orgId" from session_lookup($1)', [digest(token)]);
  return rows[0] ?? null;
}

/** Não informa se o email existe: a resposta é sempre a mesma. */
export const requestLogin = (email: string) => pool.query('select login_request($1)', [email]);

async function start(sql: string, id: string | null, failure: string) {
  const token = randomBytes(32).toString('base64url');
  const { rows } = id ? await pool.query(sql, [id, digest(token)]) : { rows: [] };
  if (!rows[0]?.ok) throw new AppError(410, failure);
  return token;
}
export const confirmLogin = (link: string) =>
  start('select login_consume($1, $2) as ok', verifiedId('login', link), 'Este link já foi usado ou venceu. Peça outro.');
export const acceptInvite = (link: string) =>
  start('select invite_accept($1, $2) as ok', verifiedId('invite', link), 'Este convite já foi usado ou venceu. Peça outro a quem convidou você.');


/** Também não informa se o email já tem conta: nesse caso a pessoa recebe um link de entrada. */
export const requestSignup = (s: { email: string; name: string; org: string; source: string }) =>
  pool.query('select signup_request($1, $2, $3, $4)', [s.email, s.name, s.org, s.source]);
export const confirmSignup = (link: string) =>
  start('select signup_consume($1, $2) as ok', verifiedId('signup', link), 'Este link já foi usado ou venceu. Se sua conta já existe, entre com seu email.');

export async function inviteInfo(link: string) {
  const id = verifiedId('invite', link);
  if (!id) return null;
  const { rows } = await pool.query('select org, name, email from invite_lookup($1)', [id]);
  return (rows[0] ?? null) as { org: string; name: string; email: string } | null;
}

export const endSession = (token: string) => pool.query('select session_end($1)', [digest(token)]);
export async function sessionOrgs(token: string) {
  const { rows } = await pool.query('select id, name from session_orgs($1)', [digest(token)]);
  return rows as { id: string; name: string }[];
}
export async function switchOrg(token: string, orgId: string) {
  const { rows } = await pool.query('select session_switch($1, $2) as ok', [digest(token), orgId]);
  if (!rows[0].ok) throw invalid('Você não faz parte dessa organização.');
}
