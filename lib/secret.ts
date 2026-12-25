import { createHmac, timingSafeEqual } from 'node:crypto';

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32 || s.startsWith('troque-')) throw new Error('Defina SESSION_SECRET com um valor aleatório.');
  return s;
}
export const mac = (body: string) => createHmac('sha256', secret()).update(body).digest();
export function macMatches(body: string, signature: string) {
  const given = Buffer.from(signature, 'base64url');
  const expected = mac(body);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
