import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type pg from 'pg';
import { record, transaction, type Tx } from './db.ts';
import { AppError, notFound } from './errors.ts';
import { MANAGER, requireNode } from './nodes.ts';
import { hasFeature, requireFeature } from './plan.ts';
import { mac, macMatches } from './secret.ts';
import { linkMatches, readLink, signedUrl } from './signed-link.ts';
import { signDownload } from './storage.ts';
import { requirePreview, requireSafe } from './uploads.ts';

const derive = promisify(scrypt) as (password: string, salt: Buffer, size: number) => Promise<Buffer>;
const hashPassword = async (password: string) => {
  const salt = randomBytes(16);
  return `${salt.toString('base64url')}.${(await derive(password.normalize('NFC'), salt, 32)).toString('base64url')}`;
};
const passwordMatches = async (password: string, stored: string) => {
  const [salt, hash] = stored.split('.').map((s) => Buffer.from(s, 'base64url')) as [Buffer, Buffer];
  return timingSafeEqual(await derive(password.normalize('NFC'), salt, 32), hash);
};

/** Um link dá acesso a quem está fora: exige o mesmo nível de quem concede acessos. */
export async function createShare(tx: Tx, nodeId: string, o: { days: number | null; password: string }) {
  await requireNode(tx, nodeId, MANAGER);
  if (o.password) await requireFeature(tx.q, tx.session.orgId, 'sharePassword');
  const { rows } = await tx.q(`insert into share_links (org_id, node_id, created_by, expires_at, password_hash)
    values ($1, $2, $3, now() + $4 * interval '1 day', $5) returning id`,
    [tx.session.orgId, nodeId, tx.session.userId, o.days, o.password ? await hashPassword(o.password) : null]);
  await record(tx, 'share.created', nodeId, { days: o.days, password: Boolean(o.password) });
  return { url: signedUrl('share', rows[0].id) };
}

export async function listShares(tx: Tx, nodeId: string) {
  await requireNode(tx, nodeId, MANAGER);
  const { rows } = await tx.q(`select s.id, s.expires_at as "expiresAt", s.password_hash is not null as password, s.downloads, u.name as author
    from share_links s left join users u on u.id = s.created_by
    where s.node_id = $1 and s.revoked_at is null and (s.expires_at is null or s.expires_at > now()) order by s.created_at desc`, [nodeId]);
  return { shares: rows.map((s) => ({ ...s, url: signedUrl('share', s.id) })), canPassword: await hasFeature(tx.q, tx.session.orgId, 'sharePassword') };
}

export async function revokeShare(tx: Tx, id: string) {
  const { rows } = await tx.q('select node_id from share_links where id = $1 and revoked_at is null', [id]);
  if (!rows[0]) throw notFound();
  await requireNode(tx, rows[0].node_id, MANAGER);
  await tx.q('update share_links set revoked_at = now() where id = $1', [id]);
  await record(tx, 'share.revoked', rows[0].node_id);
}

// Prova de que a senha foi digitada. Amarrada ao link e à senha dele, com validade própria.
const PASS_SECONDS = 12 * 60 * 60;
const passBody = (id: string, hash: string, until: string) => `share-pass:${id}:${hash}:${until}`;
export const PASS_COOKIE = 'acervo_share';

type ShareTx = { q: pg.PoolClient['query']; orgId: string; linkId: string; rootId: string };
type Gate = { id: string; passwordHash: string | null; locked: boolean };

/** Porta do visitante: papel do banco que só enxerga o item do link e o que há dentro dele. */
const withLink = <T>(token: string, fn: (tx: ShareTx, gate: Gate) => Promise<T>) => transaction(async (q) => {
  const gone = new AppError(404, 'Este link não está mais disponível. Peça um novo a quem enviou.');
  const link = readLink(token);
  if (!link || !linkMatches('share', link)) throw gone;
  const { rows: [s] } = await q('select * from share_lookup($1)', [link.id]);
  if (!s) throw gone;
  await q("select set_config('app.org_id', $1, true), set_config('app.share_id', $2, true), set_config('app.share_node', $3, true)", [s.org_id, link.id, s.node_id]);
  await q('set local role acervo_share');
  return fn({ q, orgId: s.org_id, linkId: link.id, rootId: s.node_id }, { id: link.id, passwordHash: s.password_hash, locked: s.locked });
});

function isOpen(gate: Gate, pass: string | undefined) {
  if (!gate.passwordHash) return true;
  const [until, signature] = (pass ?? '').split('.');
  return Boolean(until && signature) && Number(until) > Date.now() / 1000 && macMatches(passBody(gate.id, gate.passwordHash, until!), signature!);
}

export const viewShare = (token: string, pass: string | undefined, folderId: string | null) => withLink(token, async (tx, gate) => {
  if (!isOpen(gate, pass)) return { locked: true as const };
  const { rows: [folder] } = await tx.q('select id, kind, name from nodes where id = $1', [folderId ?? tx.rootId]);
  if (!folder) throw notFound();
  const { rows: items } = await tx.q(`select n.id, n.kind, n.name, n.updated_at as "updatedAt", v.size, v.scan
    from nodes n left join versions v on v.id = n.current_version_id
    where ${folder.kind === 'folder' ? 'n.parent_id' : 'n.id'} = $1 order by n.kind desc, lower(n.name)`, [folder.id]);
  // A RLS encerra a subida no item compartilhado: pastas acima dele não aparecem.
  const { rows: path } = await tx.q(`with recursive up as (
      select id, parent_id, name, 0 as depth from nodes where id = $1
      union all select n.id, n.parent_id, n.name, depth + 1 from nodes n join up on n.id = up.parent_id)
    select id, name from up order by depth desc`, [folder.id]);
  const { rows: [meta] } = await tx.q('select o.name as org, s.expires_at as "expiresAt" from organizations o, share_links s');
  return { locked: false as const, ...meta, kind: folder.kind, path, items };
});

/** Confere a senha e devolve o valor do cookie. Vinte erros travam o link por 15 minutos. */
export async function unlockShare(token: string, password: string) {
  const outcome = await withLink(token, async (tx, gate) => {
    if (gate.locked) return { status: 429, error: 'Muitas senhas erradas. Tente de novo em 15 minutos.' };
    if (gate.passwordHash && !(await passwordMatches(password, gate.passwordHash))) {
      await tx.q(`update share_links set failures = case when failures >= 19 then 0 else failures + 1 end,
        locked_until = case when failures >= 19 then now() + interval '15 minutes' end`);
      return { status: 403, error: 'Senha incorreta.' };
    }
    await tx.q('update share_links set failures = 0');
    const until = String(Math.floor(Date.now() / 1000) + PASS_SECONDS);
    return { pass: `${until}.${mac(passBody(gate.id, gate.passwordHash ?? '', until)).toString('base64url')}` };
  });
  // O erro sai fora da transação para que a contagem de tentativas seja gravada.
  if ('error' in outcome) throw new AppError(outcome.status!, outcome.error!);
  return `${PASS_COOKIE}=${outcome.pass}; Path=/api/share/${token}; HttpOnly; SameSite=Lax; Max-Age=${PASS_SECONDS}${process.env.APP_ORIGIN?.startsWith('https:') ? '; Secure' : ''}`;
}

async function openShared(tx: ShareTx, gate: Gate, pass: string | undefined, nodeId: string, confirmed: boolean) {
  if (!isOpen(gate, pass)) throw new AppError(403, 'Este link pede uma senha. Abra o link de novo para digitar.');
  const { rows: [v] } = await tx.q(`select n.name, v.storage_key as key, v.number, v.scan, v.size from nodes n
    join versions v on v.id = n.current_version_id where n.id = $1`, [nodeId]);
  if (!v) throw notFound();
  requireSafe(v.scan, confirmed);
  return v as { name: string; key: string; number: number; size: number };
}

const recordVisit = (tx: ShareTx, type: 'share.downloaded' | 'share.viewed', nodeId: string, version: number) =>
  tx.q('insert into events (org_id, node_id, type, data) values ($1, $2, $3, $4)', [tx.orgId, nodeId, type, { version }]);

export const shareDownload = (token: string, pass: string | undefined, nodeId: string, confirmed: boolean) => withLink(token, async (tx, gate) => {
  const v = await openShared(tx, gate, pass, nodeId, confirmed);
  await tx.q('update share_links set downloads = downloads + 1');
  await recordVisit(tx, 'share.downloaded', nodeId, v.number);
  return signDownload(v.key, v.name);
});

export const sharePreview = (token: string, pass: string | undefined, nodeId: string, confirmed: boolean) => withLink(token, async (tx, gate) => {
  const v = await openShared(tx, gate, pass, nodeId, confirmed);
  const { type } = requirePreview(v.name, Number(v.size));
  await recordVisit(tx, 'share.viewed', nodeId, v.number);
  return { url: await signDownload(v.key, v.name, type) };
});
