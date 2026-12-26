import type { Tx } from './db.ts';

const LIMIT = 100;

/** Mesma regra da coluna search_name (006_search.sql). */
export const searchable = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/**
 * Procura por nome, com todas as palavras em qualquer ordem. Desce a partir do que a pessoa enxerga:
 * o que está na lixeira ou fora do acesso dela nunca entra, nem como parte do caminho.
 */
export async function search(tx: Tx, raw: string) {
  const query = searchable(raw);
  const words = query.split(/\s+/).filter(Boolean).map((w) => `%${w.replace(/[\\%_]/g, '\\$&')}%`);
  if (query.length < 2) return { items: [], more: false };
  // "offset 0" impede planos que releem a organização inteira a cada passo quando faltam estatísticas no banco.
  const start = tx.role !== 'member'
    ? 'nodes n where n.org_id = $4 and n.parent_id is null and n.deleted_at is null and $3::uuid is not null'
    : `grants g cross join lateral (select * from nodes where org_id = $4 and id = g.node_id and deleted_at is null offset 0) n
        where g.user_id = $3 and not (select trashed from node_access(n.id))
        and (n.parent_id is null or (select level from node_access(n.parent_id)) = 0)`;
  const { rows } = await tx.q(`with recursive tree as (
      select n.id, null::uuid as folder, '{}'::text[] as path, n.name, n.search_name, n.kind, n.updated_at, n.current_version_id from ${start}
      union all
      select n.id, tree.id, tree.path || tree.name, n.name, n.search_name, n.kind, n.updated_at, n.current_version_id
      from tree cross join lateral (
        select * from nodes where org_id = $4 and parent_id = tree.id and deleted_at is null
        offset 0
      ) n where tree.kind = 'folder'
    ), found as (
      select *, starts_with(search_name, $2) as first from tree where search_name like all($1)
      order by first desc, length(search_name), search_name, id limit ${LIMIT + 1}
    )
    select f.id, f.kind, f.name, f.updated_at as "updatedAt", null as "deletedAt", v.size, v.number as version, v.scan, f.folder, f.path
    from found f left join lateral (select size, number, scan from versions where id = f.current_version_id limit 1) v on true
    order by f.first desc, length(f.search_name), f.search_name, f.id`, [words, query, tx.session.userId, tx.session.orgId]);
  return { items: rows.slice(0, LIMIT), more: rows.length > LIMIT };
}
