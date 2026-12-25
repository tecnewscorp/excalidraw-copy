import type { PortalTx } from './db.ts';
import { conflict, invalid, notFound } from './errors.ts';
import { cleanName } from './nodes.ts';
import { freeName } from './open-request.ts';
import { openUpload, plan, receive, type UploadInput, type UploadRow } from './uploads.ts';

export const PORTAL_MAX_SIZE = 500 * 1024 ** 2;
export const PORTAL_MAX_FILES = 300;

export async function portalView(tx: PortalTx) {
  const { rows } = await tx.q(`select r.title, r.period, r.due, r.status, o.name as office, c.name as client, c.contact_name as "contactName"
    from requests r, organizations o, clients c`);
  // Nomes dos arquivos enviados, sem download: o link pode ser encaminhado a outra pessoa.
  const items = await tx.q(`select i.id, i.label, i.status, i.note,
    coalesce((select json_agg(n.name order by f.created_at) from item_files f join nodes n on n.id = f.node_id
      where f.item_id = i.id and n.deleted_at is null), '[]') as files
    from request_items i order by i.position`);
  return { ...rows[0], items: items.rows };
}

async function requireItem(tx: PortalTx, id: string) {
  const { rows } = await tx.q('select i.id, i.label, i.status, r.status as request, r.folder_id, r.client_id from request_items i, requests r where i.id = $1 for update of i', [id]);
  const item = rows[0] as { id: string; label: string; status: string; request: string; folder_id: string; client_id: string } | undefined;
  if (!item) throw notFound();
  if (item.request !== 'open') throw conflict('Esta solicitação já foi concluída.');
  if (item.status === 'accepted') throw conflict('O escritório já conferiu este documento.');
  return item;
}

const log = (tx: PortalTx, item: { folder_id: string; client_id: string }, type: string, data: object, nodeId = item.folder_id) =>
  tx.q('insert into events (org_id, client_id, node_id, type, data) values ($1, $2, $3, $4, $5)', [tx.orgId, item.client_id, nodeId, type, data]);

export async function declareNone(tx: PortalTx, itemId: string) {
  const item = await requireItem(tx, itemId);
  if (item.status !== 'pending' && item.status !== 'rejected') throw conflict('Este documento já foi enviado.');
  await tx.q("update request_items set status = 'none', note = null where id = $1", [itemId]);
  await log(tx, item, 'item.none', { item: item.label });
}

export async function beginPortalUpload(tx: PortalTx, itemId: string, raw: Omit<UploadInput, 'parentId'>) {
  const item = await requireItem(tx, itemId);
  const input = { ...raw, name: cleanName(raw.name), parentId: item.folder_id };
  if (input.size > PORTAL_MAX_SIZE) throw invalid('O arquivo passa do limite de 500 MB.');
  const open = await tx.q<UploadRow>(`select * from uploads where item_id = $1 and status = 'open' and expires_at > now() + interval '1 hour'
    and name = $2 and size = $3 and last_modified = $4 order by created_at desc limit 1`, [itemId, input.name, input.size, input.lastModified]);
  if (open.rows[0]) {
    const resumed = await plan(open.rows[0]);
    if (resumed) return resumed;
    await tx.q("update uploads set status = 'aborted' where id = $1", [open.rows[0].id]);
  }
  const { rows } = await tx.q("select count(*) as n from uploads where status <> 'aborted'");
  if (rows[0].n >= PORTAL_MAX_FILES) throw conflict('Esta solicitação atingiu o limite de arquivos. Fale com o escritório.');
  return openUpload(tx.q, tx.orgId, { itemId }, input);
}

export async function completePortalUpload(tx: PortalTx, uploadId: string) {
  const { rows } = await tx.q<UploadRow & { item_id: string }>('select * from uploads where id = $1 for update', [uploadId]);
  const u = rows[0];
  if (!u || u.status === 'aborted') throw notFound();
  if (u.status === 'done') return;
  const item = await requireItem(tx, u.item_id);
  await receive(u);

  // Nunca vira nova versão de um arquivo existente: quem está de fora só acrescenta.
  await tx.q("select pg_advisory_xact_lock(hashtextextended('folder:' || $1, 0))", [item.folder_id]);
  const name = await freeName(tx.q, item.folder_id, u.name);
  const node = await tx.q("insert into nodes (org_id, parent_id, kind, name) values ($1, $2, 'file', $3) returning id", [tx.orgId, item.folder_id, name]);
  const nodeId = node.rows[0].id as string;
  const version = await tx.q(`insert into versions (org_id, node_id, number, storage_key, size, mime, client_id)
    values ($1, $2, 1, $3, $4, $5, $6) returning id`, [tx.orgId, nodeId, u.storage_key, u.size, u.mime, item.client_id]);
  await tx.q('update nodes set current_version_id = $2 where id = $1', [nodeId, version.rows[0].id]);
  await tx.q("update uploads set status = 'done', version_id = $2 where id = $1", [uploadId, version.rows[0].id]);
  await tx.q('insert into item_files (org_id, item_id, node_id) values ($1, $2, $3)', [tx.orgId, item.id, nodeId]);
  await tx.q("update request_items set status = 'sent', note = null where id = $1", [item.id]);
  await log(tx, item, 'version.created', { version: 1, size: u.size }, nodeId);
}
