import { mac, macMatches } from './secret.ts';

// O link é derivado, não guardado: um vazamento do banco não expõe links válidos.
// Trocar link_version invalida os anteriores.
const body = (requestId: string, version: number) => `portal:${requestId}:${version}`;

export function portalUrl(requestId: string, version: number) {
  const id = Buffer.from(requestId.replaceAll('-', ''), 'hex').toString('base64url');
  return `${process.env.APP_ORIGIN}/p/${id}.${mac(body(requestId, version)).toString('base64url')}`;
}

export function readPortalToken(token: string) {
  const [id, signature, extra] = token.split('.');
  const hex = Buffer.from(id ?? '', 'base64url').toString('hex');
  if (hex.length !== 32 || !signature || extra !== undefined) return null;
  return { requestId: hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5'), signature };
}

export const portalSignatureMatches = (t: { requestId: string; signature: string }, version: number) =>
  macMatches(body(t.requestId, version), t.signature);
