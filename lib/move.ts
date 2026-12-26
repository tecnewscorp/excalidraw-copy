import type { Tx } from './db.ts';
import { move } from './nodes.ts';

/** Verdadeiro se a pasta, ou alguma acima dela, tem link público ativo: o que entra nela fica visível fora da equipe. */
export async function hasPublicLink(tx: Tx, id: string | null) {
  if (!id) return false;
  const { rows } = await tx.q(`with recursive up as (
      select id, parent_id from nodes where id = $1
      union all select n.id, n.parent_id from nodes n join up on n.id = up.parent_id)
    select exists (select from share_links s join up on up.id = s.node_id
      where s.revoked_at is null and (s.expires_at is null or s.expires_at > now())) as open`, [id]);
  return rows[0].open as boolean;
}

/** Move todos ou nenhum. Devolve de onde saíram, para desfazer, e se passaram a ficar visíveis por link. */
export async function moveAll(tx: Tx, ids: string[], parentId: string | null) {
  let from: string | null = null, exposed = false;
  const open = await hasPublicLink(tx, parentId);
  for (const [i, id] of [...new Set(ids)].entries()) {
    const source = await move(tx, id, parentId);
    if (i === 0) { from = source; exposed = open && !(await hasPublicLink(tx, source)); }
  }
  return { from, exposed };
}
