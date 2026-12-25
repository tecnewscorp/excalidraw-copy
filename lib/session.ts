import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Session } from './db.ts';

export const COOKIE = 'acervo_session';
export const MAX_AGE = 60 * 60 * 12;

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32 || s.startsWith('troque-')) throw new Error('Defina SESSION_SECRET com um valor aleatório.');
  return s;
}
const mac = (body: string) => createHmac('sha256', secret()).update(body).digest();

export function seal(session: Session, now = Date.now()) {
  const body = Buffer.from(JSON.stringify({ ...session, exp: now + MAX_AGE * 1000 })).toString('base64url');
  return `${body}.${mac(body).toString('base64url')}`;
}

export function unseal(token: string | undefined, now = Date.now()): Session | null {
  const [body, sig] = token?.split('.') ?? [];
  if (!body || !sig) return null;
  const given = Buffer.from(sig, 'base64url');
  const expected = mac(body);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const { userId, orgId, exp } = JSON.parse(Buffer.from(body, 'base64url').toString());
  return exp > now ? { userId, orgId } : null;
}

/** Provisório até entrar o provedor de identidade. Nunca ativo em produção. */
export const devLoginEnabled = () => process.env.DEV_LOGIN === 'true' && process.env.NODE_ENV !== 'production';
