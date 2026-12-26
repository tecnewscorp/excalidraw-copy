import { mac, macMatches } from './secret.ts';

// Links derivados, não guardados: um vazamento do banco não expõe links válidos.
// A finalidade entra na assinatura, então um link do portal não serve como link de acesso.
type Purpose = 'portal' | 'login' | 'invite' | 'share' | 'signup';
const PATH = { portal: 'p', login: 'entrar/confirmar', invite: 'convite', share: 's', signup: 'criar-conta/confirmar' };
const body = (purpose: Purpose, id: string, version: number) => `${purpose}:${id}:${version}`;

export function signedUrl(purpose: Purpose, id: string, version = 1) {
  const short = Buffer.from(id.replaceAll('-', ''), 'hex').toString('base64url');
  return `${process.env.APP_ORIGIN}/${PATH[purpose]}/${short}.${mac(body(purpose, id, version)).toString('base64url')}`;
}

export function readLink(token: string) {
  const [id, signature, extra] = token.split('.');
  const hex = Buffer.from(id ?? '', 'base64url').toString('hex');
  if (hex.length !== 32 || !signature || extra !== undefined) return null;
  return { id: hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5'), signature };
}

export const linkMatches = (purpose: Purpose, link: { id: string; signature: string }, version = 1) =>
  macMatches(body(purpose, link.id, version), link.signature);

/** Para links sem versão: devolve o id só se a assinatura confere. */
export function verifiedId(purpose: Purpose, token: string) {
  const link = readLink(token);
  return link && linkMatches(purpose, link) ? link.id : null;
}
