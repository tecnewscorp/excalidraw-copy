import { isUniqueViolation, record, type Tx } from './db.ts';
import { AppError, conflict, forbidden, invalid, notFound } from './errors.ts';

export const VIEWER = 1, EDITOR = 2, MANAGER = 3;

export type NodeRow = {
  id: string; parent_id: string | null; kind: 'folder' | 'file'; name: string;
  current_version_id: string | null; deleted_at: Date | null;
};

export function cleanName(raw: string) {
  const name = raw.normalize('NFC').trim();
  if (!name || name.length > 255 || name === '.' || name === '..' || /[\/\\\u0000-\u001f\u007f]/.test(name)) {
    throw invalid('Nome inválido. Use até 255 caracteres, sem barras.');
  }
  return name;
}

const isAdmin = (tx: Tx) => tx.role !== 'member';

/** Carrega o nó exigindo nível mínimo. Itens na lixeira só aparecem se pedidos. */
export async function requireNode(tx: Tx, id: string, min: number, { trashed = false } = {}) {
  const { rows } = await tx.q('select n.*, a.level, a.trashed from nodes n, node_access(n.id) a where n.id = $1', [id]);
  const node = rows[0] as (NodeRow & { level: number; trashed: boolean }) | undefined;
  if (!node || node.level < VIEWER || (node.trashed && !trashed)) throw notFound();
  if (node.level < min) throw forbidden();
  return node;
}

/** Permissão para criar dentro de um destino. A raiz é só de administradores. */
export async function requireDestination(tx: Tx, parentId: string | null) {
  if (!parentId) {
    if (!isAdmin(tx)) throw forbidden();
    return;
  }
  const parent = await requireNode(tx, parentId, EDITOR);
  if (parent.kind !== 'folder') throw invalid('O destino precisa ser uma pasta.');
}

const LIST = `select n.id, n.parent_id as "parentId", n.kind, n.name, n.updated_at as "updatedAt",
  n.deleted_at as "deletedAt", v.size, v.number as version, v.sha256, v.scan, a.level
  from nodes n left join versions v on v.id = n.current_version_id, node_access(n.id) a`;

export async function listFolder(tx: Tx, parentId: string | null) {
  if (parentId) {
    const folder = await requireNode(tx, parentId, VIEWER);
    if (folder.kind !== 'folder') throw invalid('Este item não é uma pasta.');
    const items = await tx.q(`${LIST} where n.parent_id = $1 and n.deleted_at is null order by n.kind desc, lower(n.name)`, [parentId]);
    // Só ancestrais que a pessoa pode ver: o caminho não revela pastas superiores.
    const path = await tx.q(`with recursive up as (
        select id, parent_id, name, 0 as depth from nodes where id = $1
        union all select n.id, n.parent_id, n.name, depth + 1 from nodes n join up on n.id = up.parent_id)
      select up.id, up.name from up, node_access(up.id) a where a.level > 0 order by depth desc`, [parentId]);
    return { items: items.rows, path: path.rows, level: folder.level };
  }
  const { rows } = isAdmin(tx)
    ? await tx.q(`${LIST} where n.parent_id is null and n.deleted_at is null order by n.kind desc, lower(n.name)`)
    // Membro: a raiz mostra o topo de cada ramo compartilhado com ele.
    : await tx.q(`${LIST} where n.id in (select node_id from grants where user_id = $1) and not a.trashed
        and (n.parent_id is null or (select level from node_access(n.parent_id)) = 0)
        order by n.kind desc, lower(n.name)`, [tx.session.userId]);
  return { items: rows, path: [], level: isAdmin(tx) ? MANAGER : 0 };
}

export async function listTrash(tx: Tx) {
  const { rows } = await tx.q(`${LIST} where n.deleted_at is not null and a.level >= $1 order by n.deleted_at desc limit 200`, [EDITOR]);
  return rows;
}

const nameTaken = (e: unknown): never => {
  if (isUniqueViolation(e)) throw conflict('Já existe um item com esse nome nesta pasta.');
  throw e;
};

export async function createFolder(tx: Tx, parentId: string | null, rawName: string) {
  const name = cleanName(rawName);
  await requireDestination(tx, parentId);
  const { rows } = await tx.q(
    "insert into nodes (org_id, parent_id, kind, name, created_by) values ($1, $2, 'folder', $3, $4) returning id",
    [tx.session.orgId, parentId, name, tx.session.userId]).catch(nameTaken);
  await record(tx, 'folder.created', rows[0].id, { name });
  return rows[0].id as string;
}

export async function rename(tx: Tx, id: string, rawName: string) {
  const name = cleanName(rawName);
  const node = await requireNode(tx, id, EDITOR);
  await tx.q('update nodes set name = $2, updated_at = now() where id = $1', [id, name]).catch(nameTaken);
  await record(tx, 'node.renamed', id, { from: node.name, to: name });
}

/** Mover muda quem herda acesso, por isso exige gestor na origem. Devolve a pasta de onde o item saiu. */
export async function move(tx: Tx, id: string, parentId: string | null) {
  // Serializa movimentos da organização: dois simultâneos poderiam formar um ciclo.
  await tx.q("select pg_advisory_xact_lock(hashtextextended('move:' || $1, 0))", [tx.session.orgId]);
  const node = await requireNode(tx, id, MANAGER);
  await requireDestination(tx, parentId);
  if (node.parent_id === parentId) return node.parent_id;
  if (parentId) {
    const cycle = await tx.q(`with recursive up as (
        select id, parent_id from nodes where id = $1
        union all select n.id, n.parent_id from nodes n join up on n.id = up.parent_id)
      select 1 from up where id = $2`, [parentId, id]);
    if (cycle.rowCount) throw invalid('Uma pasta não pode ser movida para dentro dela mesma.');
  }
  // Não mexe em updated_at: organizar pastas não altera o arquivo.
  await tx.q('update nodes set parent_id = $2 where id = $1', [id, parentId]).catch((e) => {
    if (isUniqueViolation(e)) throw conflict(`Já existe "${node.name}" na pasta de destino. Renomeie um dos dois antes de mover.`);
    throw e;
  });
  await record(tx, 'node.moved', id, { from: node.parent_id, to: parentId });
  return node.parent_id;
}

export async function trash(tx: Tx, id: string) {
  await requireNode(tx, id, EDITOR);
  await tx.q('update nodes set deleted_at = now() where id = $1', [id]);
  await record(tx, 'node.trashed', id);
}

export async function restore(tx: Tx, id: string) {
  const node = await requireNode(tx, id, EDITOR, { trashed: true });
  if (!node.deleted_at) throw conflict('Este item não está na lixeira.');
  if (node.parent_id) {
    const { rows } = await tx.q('select trashed from node_access($1)', [node.parent_id]);
    if (rows[0].trashed) throw conflict('A pasta deste item também está na lixeira. Restaure a pasta primeiro.');
  }
  const done = await tx.q('update nodes set deleted_at = null, updated_at = now() where id = $1', [id]).catch(nameTaken);
  if (!done.rowCount) throw notFound(); // excluído de vez neste meio tempo
  await record(tx, 'node.restored', id);
}

export async function details(tx: Tx, id: string) {
  const node = await requireNode(tx, id, VIEWER);
  const versions = await tx.q(`select v.id, v.number, v.size, v.sha256, v.scan, v.created_at as "createdAt", coalesce(u.name, c.name) as author
    from versions v left join users u on u.id = v.created_by left join clients c on c.id = v.client_id where v.node_id = $1 order by v.number desc`, [id]);
  const result = { id, name: node.name, kind: node.kind, level: node.level, versions: versions.rows };
  if (node.level < MANAGER) return { ...result, people: null, events: null };
  // Acessos e histórico são só para gestores.
  const people = await tx.q(`select u.id, u.name, u.email, m.role, coalesce(g.level, 0) as level
    from memberships m join users u on u.id = m.user_id
    left join grants g on g.user_id = m.user_id and g.node_id = $1 order by lower(u.name)`, [id]);
  const events = await tx.q(`select e.id, e.type, e.data, e.created_at as "createdAt", coalesce(u.name, c.name, case when e.actor_id is not null then 'Pessoa removida' end) as actor
    from events e left join users u on u.id = e.actor_id left join clients c on c.id = e.client_id where e.node_id = $1 order by e.id desc limit 50`, [id]);
  return { ...result, people: people.rows, events: events.rows };
}

export async function setGrant(tx: Tx, id: string, userId: string, level: number) {
  await requireNode(tx, id, MANAGER);
  const member = await tx.q('select 1 from memberships where user_id = $1', [userId]);
  if (!member.rowCount) throw new AppError(404, 'Pessoa não encontrada nesta organização.');
  if (level === 0) await tx.q('delete from grants where node_id = $1 and user_id = $2', [id, userId]);
  else await tx.q(`insert into grants (org_id, node_id, user_id, level) values ($1, $2, $3, $4)
    on conflict (node_id, user_id) do update set level = excluded.level`, [tx.session.orgId, id, userId, level]);
  await record(tx, 'access.changed', id, { userId, level });
}
