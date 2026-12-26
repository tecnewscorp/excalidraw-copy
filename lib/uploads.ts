import { previewOf } from './preview.ts';
import { randomUUID } from 'node:crypto';
import { isUniqueViolation, record, type Tx } from './db.ts';
import type { Query } from './pgtypes.ts';
import { requireSpace } from './plan.ts';
import { AppError, conflict, invalid, notFound } from './errors.ts';
import { cleanName, requireDestination, requireNode, VIEWER } from './nodes.ts';
import { discard, finishMultipart, listParts, objectSize, signDownload, signPart, startMultipart } from './storage.ts';

export const PART_SIZE = 8 * 1024 * 1024;
export const MAX_SIZE = 5 * 1024 ** 3;

export type UploadRow = {
  id: string; parent_id: string | null; name: string; size: number; mime: string; part_size: number;
  storage_key: string; multipart_id: string; status: 'open' | 'done' | 'aborted'; version_id: string | null;
};
export type UploadInput = { parentId: string | null; name: string; size: number; mime: string; lastModified: number };

const partCount = (u: { size: number; part_size: number }) => Math.max(1, Math.ceil(u.size / u.part_size));

async function requireFileSlot(tx: Tx, parentId: string | null, name: string) {
  await requireDestination(tx, parentId);
  const { rows } = await tx.q(`select id, kind from nodes where parent_id is not distinct from $1
    and lower(name) = lower($2) and deleted_at is null for update`, [parentId, name]);
  if (rows[0]?.kind === 'folder') throw conflict('Já existe uma pasta com esse nome.');
  return rows[0]?.id as string | undefined;
}

/** Partes que faltam, ou null se o storage já não conhece o envio. */
export async function plan(u: UploadRow) {
  const parts = await listParts(u.storage_key, u.multipart_id);
  if (!parts) return null;
  const expected = (n: number) => Math.min(u.part_size, u.size - (n - 1) * u.part_size);
  const have = new Set(parts.filter((p) => p.Size === expected(p.PartNumber!)).map((p) => p.PartNumber));
  const missing = [];
  for (let n = 1; n <= partCount(u); n++) if (!have.has(n)) missing.push(n);
  return {
    id: u.id, partSize: u.part_size,
    parts: await Promise.all(missing.map(async (n) => ({ number: n, url: await signPart(u.storage_key, u.multipart_id, n) }))),
  };
}

/** Cria o envio ou retoma um igual que ficou pela metade. */
export async function beginUpload(tx: Tx, input: UploadInput) {
  const name = cleanName(input.name);
  if (input.size > MAX_SIZE) throw invalid('O arquivo passa do limite de 5 GB.');
  await requireFileSlot(tx, input.parentId, name);
  const open = await tx.q<UploadRow>(`select * from uploads where status = 'open' and expires_at > now() + interval '1 hour'
    and user_id = $1 and parent_id is not distinct from $2 and name = $3 and size = $4 and last_modified = $5
    order by created_at desc limit 1`, [tx.session.userId, input.parentId, name, input.size, input.lastModified]);
  if (open.rows[0]) {
    const resumed = await plan(open.rows[0]);
    if (resumed) return resumed;
    await tx.q("update uploads set status = 'aborted' where id = $1", [open.rows[0].id]);
  }

  return openUpload(tx.q, tx.session.orgId, { userId: tx.session.userId }, { ...input, name });
}

/** Fecha o multipart e confere que o conteúdo recebido está completo. */
export async function receive(u: UploadRow) {
  let size = await objectSize(u.storage_key);
  if (size === null) {
    const parts = await listParts(u.storage_key, u.multipart_id);
    const total = (parts ?? []).reduce((sum, p) => sum + (p.Size ?? 0), 0);
    if (!parts || parts.length !== partCount(u) || total !== u.size) throw conflict('O envio está incompleto. Envie o arquivo novamente para continuar.');
    await finishMultipart(u.storage_key, u.multipart_id, parts);
    size = await objectSize(u.storage_key);
  }
  if (size !== u.size) throw conflict('O tamanho recebido não confere com o arquivo original.');
}

/** Abre um envio novo no storage e o registra. O dono é um usuário ou um item de solicitação. */
export async function openUpload(q: Query, orgId: string, owner: { userId: string } | { itemId: string }, input: UploadInput) {
  await requireSpace(q, orgId, input.size, 'itemId' in owner);
  const key = `${orgId}/${randomUUID()}`;
  const multipart = await startMultipart(key, input.mime, input.name);
  const { rows } = await q<UploadRow>(`insert into uploads
    (org_id, user_id, item_id, parent_id, name, size, mime, last_modified, part_size, storage_key, multipart_id)
    values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning *`,
    [orgId, 'userId' in owner ? owner.userId : null, 'itemId' in owner ? owner.itemId : null,
      input.parentId, input.name, input.size, input.mime, input.lastModified, PART_SIZE, key, multipart]);
  return (await plan(rows[0]!))!;
}

/** Idempotente: repetir após falha de rede devolve o mesmo resultado. */
export async function completeUpload(tx: Tx, id: string) {
  const { rows } = await tx.q<UploadRow>('select * from uploads where id = $1 and user_id = $2 for update', [id, tx.session.userId]);
  const u = rows[0];
  if (!u || u.status === 'aborted') throw notFound();
  if (u.status === 'done') {
    const v = await tx.q('select node_id as "nodeId", number as version from versions where id = $1', [u.version_id]);
    return v.rows[0] as { nodeId: string; version: number };
  }
  // O acesso pode ter sido revogado durante o envio.
  let nodeId = await requireFileSlot(tx, u.parent_id, u.name);

  await receive(u);

  const { orgId, userId } = tx.session;
  if (!nodeId) {
    try {
      const created = await tx.q("insert into nodes (org_id, parent_id, kind, name, created_by) values ($1, $2, 'file', $3, $4) returning id",
        [orgId, u.parent_id, u.name, userId]);
      nodeId = created.rows[0].id as string;
    } catch (e) {
      if (isUniqueViolation(e)) throw conflict('Outro envio com o mesmo nome terminou agora. Tente de novo.');
      throw e;
    }
  }
  const v = await tx.q(`insert into versions (org_id, node_id, number, storage_key, size, mime, created_by)
    select $1, $2, coalesce(max(number), 0) + 1, $3, $4, $5, $6 from versions where node_id = $2 returning id, number`,
    [orgId, nodeId, u.storage_key, u.size, u.mime, userId]);
  const version = v.rows[0] as { id: string; number: number };
  await tx.q('update nodes set current_version_id = $2, updated_at = now() where id = $1', [nodeId, version.id]);
  await tx.q("update uploads set status = 'done', version_id = $2 where id = $1", [id, version.id]);
  await record(tx, 'version.created', nodeId, { version: version.number, size: u.size });
  return { nodeId, version: version.number };
}

export async function abortUpload(tx: Tx, id: string) {
  const { rows } = await tx.q<UploadRow>("select * from uploads where id = $1 and user_id = $2 and status = 'open' for update", [id, tx.session.userId]);
  if (!rows[0]) throw notFound();
  await discard(rows[0].storage_key, rows[0].multipart_id);
  await tx.q("update uploads set status = 'aborted' where id = $1", [id]);
}

/** Só libera o que o antivírus aprovou. Arquivo não verificável exige confirmação de quem baixa. */
export function requireSafe(scan: string, confirmed: boolean) {
  if (scan === 'pending') throw conflict('O antivírus ainda está verificando este arquivo. Tente em instantes.');
  if (scan === 'infected') throw new AppError(403, 'Arquivo bloqueado pelo antivírus.');
  if (scan === 'unscanned' && !confirmed) throw conflict('Este arquivo não pôde ser verificado. Volte e confirme o download.');
}

export async function openVersion(tx: Tx, nodeId: string, number: number | undefined, confirmed: boolean) {
  const node = await requireNode(tx, nodeId, VIEWER);
  const { rows: [v] } = await tx.q(number
    ? 'select storage_key, number, scan, size from versions where node_id = $1 and number = $2'
    : 'select v.storage_key, v.number, v.scan, v.size from versions v join nodes n on n.current_version_id = v.id where n.id = $1',
    number ? [nodeId, number] : [nodeId]);
  if (!v) throw notFound();
  requireSafe(v.scan, confirmed);
  return { name: node.name, key: v.storage_key as string, size: Number(v.size), event: { version: v.number, ...(v.scan === 'unscanned' && { unscanned: true }) } };
}

export async function downloadUrl(tx: Tx, nodeId: string, number?: number, confirmed = false) {
  const v = await openVersion(tx, nodeId, number, confirmed);
  await record(tx, 'file.downloaded', nodeId, v.event);
  return signDownload(v.key, v.name);
}

export function requirePreview(name: string, size: number) {
  const preview = previewOf(name, size);
  if (!preview) throw new AppError(415, 'Este arquivo não tem visualização. Baixe para abrir.');
  return preview;
}

export async function previewUrl(tx: Tx, nodeId: string, number?: number, confirmed = false) {
  const v = await openVersion(tx, nodeId, number, confirmed);
  const { type } = requirePreview(v.name, v.size);
  await record(tx, 'file.viewed', nodeId, v.event);
  return { url: await signDownload(v.key, v.name, type) };
}
