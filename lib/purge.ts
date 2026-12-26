import { record, type Tx } from './db.ts';
import { conflict, forbidden, notFound } from './errors.ts';
import { MANAGER, requireNode } from './nodes.ts';

const LOCK_NOT_AVAILABLE = '55P03', DEADLOCK = '40P01', FOREIGN_KEY = '23503', REFUSED = 'AC001';

/** A verificação do antivírus segura o arquivo enquanto lê. Em vez de esperar minutos, avisa. */
async function purge<T>(tx: Tx, sql: string, params: unknown[]) {
  await tx.q("set local lock_timeout = '5s'");
  const { rows } = await tx.q(sql, params).catch((e: { code?: string }) => {
    if (e.code === LOCK_NOT_AVAILABLE || e.code === DEADLOCK) throw conflict('Um destes arquivos está em uso ou em verificação. Tente de novo em instantes.');
    if (e.code === REFUSED || e.code === FOREIGN_KEY) throw conflict('Algo mudou enquanto você confirmava. Atualize a página e confira de novo.');
    throw e;
  });
  return rows as T[];
}

/** O que some junto, para a pessoa saber antes de confirmar. */
async function summary(tx: Tx, ids: string[]) {
  const tree = (await tx.q<{ id: string; kind: string }>('select id, kind from purge_tree($1)', [ids])).rows;
  const of = (kind: string) => tree.filter((n) => n.kind === kind).map((n) => n.id);
  const files = of('file'), folders = of('folder');
  // Listas como parâmetro: o banco as consulta por hash. Vindas de uma subconsulta, percorreria uma a uma.
  const { rows } = await tx.q(`with c as materialized (select id from clients where folder_id = any($2))
    select (select coalesce(sum(size), 0)::bigint from versions where node_id = any($1)) as size,
      (select count(*) from c) as contacts,
      (select count(*) from requests where folder_id = any($2) or client_id in (select id from c)) as requests`, [files, folders]);
  return { files: files.length, folders: folders.length, ...rows[0] } as { files: number; folders: number; size: number; contacts: number; requests: number };
}

async function requireTrashed(tx: Tx, id: string) {
  const node = await requireNode(tx, id, MANAGER, { trashed: true });
  if (!node.deleted_at) throw conflict('Só é possível excluir o que está na lixeira.');
  return node;
}

export async function nodeSummary(tx: Tx, id: string) {
  await requireTrashed(tx, id);
  return summary(tx, [id]);
}

export async function purgeNode(tx: Tx, id: string) {
  const node = await requireTrashed(tx, id);
  const { files, size } = await summary(tx, [id]);
  await purge(tx, 'select purge_nodes($1)', [[id]]);
  // O item não existe mais: o registro fica na pasta onde ele estava.
  await record(tx, 'node.purged', node.parent_id, { name: node.name, files, size });
}

const requireAdmin = (tx: Tx) => { if (tx.role === 'member') throw forbidden(); };
const inTrash = async (tx: Tx, before: string) =>
  (await tx.q('select id, parent_id, name from nodes where deleted_at <= $1::timestamptz order by deleted_at', [before])).rows as { id: string; parent_id: string | null; name: string }[];

/** `before` volta na confirmação: o que entrar na lixeira depois do resumo não é apagado. */
export async function trashSummary(tx: Tx) {
  requireAdmin(tx);
  const { rows } = await tx.q('select max(deleted_at)::text as before from nodes');
  const before = rows[0].before as string | null;
  return { ...(await summary(tx, before ? (await inTrash(tx, before)).map((n) => n.id) : [])), before };
}

export async function emptyTrash(tx: Tx, before: string) {
  requireAdmin(tx);
  const nodes = await inTrash(tx, before);
  if (!nodes.length) return;
  await purge(tx, 'select purge_nodes($1)', [nodes.map((n) => n.id)]);
  await tx.q(`insert into events (org_id, actor_id, node_id, type, data)
    select $1, $2, parent, 'node.purged', jsonb_build_object('name', name) from unnest($3::uuid[], $4::text[]) t(parent, name)`,
    [tx.session.orgId, tx.session.userId, nodes.map((n) => n.parent_id), nodes.map((n) => n.name)]);
}

/** Intervalo explícito: se outra pessoa enviar uma versão agora, a que era atual não entra na conta. */
export async function purgeVersions(tx: Tx, id: string, from: number, to: number) {
  await requireNode(tx, id, MANAGER);
  const gone = await purge<{ number: number; size: number }>(tx, 'select number, size from purge_versions($1, $2, $3)', [id, from, to]);
  if (!gone.length) throw from === to ? conflict('A versão atual não pode ser excluída. Para apagar o arquivo, use a lixeira.') : notFound();
  for (const v of gone) await record(tx, 'version.purged', id, { version: v.number, size: v.size });
}

export async function recentlyPurged(tx: Tx) {
  if (tx.role === 'member') return [];
  const { rows } = await tx.q(`select e.id, e.data->>'name' as name, e.created_at as "createdAt", coalesce(u.name, 'Pessoa removida') as actor
    from events e left join users u on u.id = e.actor_id where e.type = 'node.purged' order by e.id desc limit 20`);
  return rows;
}
