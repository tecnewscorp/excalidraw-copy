import type { Query } from './pgtypes.ts';

export type NewRequest = {
  orgId: string; clientId: string; clientFolderId: string; ownerId: string | null; routineId: string | null;
  title: string; period: string; due: string; items: string[];
};

/** Primeiro nome livre na pasta: "a.pdf", "a (2).pdf"... Quem chama serializa a pasta. */
export async function freeName(q: Query, parentId: string, name: string) {
  const { rows } = await q('select lower(name) as name from nodes where parent_id = $1 and deleted_at is null', [parentId]);
  const taken = new Set(rows.map((r) => r.name));
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  let candidate = name;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) {
    const suffix = ` (${n})${ext}`;
    candidate = stem.slice(0, 255 - suffix.length) + suffix;
  }
  return candidate;
}

/** Cria pasta, checklist e email de convite. Usada pela equipe e pelas rotinas do worker. */
export async function openRequest(q: Query, r: NewRequest) {
  await q("select pg_advisory_xact_lock(hashtextextended('folder:' || $1, 0))", [r.clientFolderId]);
  const name = await freeName(q, r.clientFolderId, `${r.period.slice(0, 7).replace('-', '.')} ${r.title.replace(/[\/\\]/g, ' ')}`);
  const folder = await q("insert into nodes (org_id, parent_id, kind, name, created_by) values ($1, $2, 'folder', $3, $4) returning id",
    [r.orgId, r.clientFolderId, name, r.ownerId]);
  const folderId = folder.rows[0].id as string;
  const request = await q(`insert into requests (org_id, client_id, routine_id, owner_id, folder_id, title, period, due)
    values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`, [r.orgId, r.clientId, r.routineId, r.ownerId, folderId, r.title, r.period, r.due]);
  const id = request.rows[0].id as string;
  await q('insert into request_items (org_id, request_id, position, label) select $1, $2, i, label from unnest($3::text[]) with ordinality t(label, i)',
    [r.orgId, id, r.items]);
  await q("insert into emails (org_id, request_id, kind) values ($1, $2, 'invite')", [r.orgId, id]);
  await q("insert into events (org_id, actor_id, node_id, type, data) values ($1, $2, $3, 'request.opened', $4)",
    [r.orgId, r.routineId ? null : r.ownerId, folderId, { title: r.title }]);
  return id;
}
