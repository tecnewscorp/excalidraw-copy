import { isUniqueViolation, record, type Tx } from './db.ts';
import { conflict, invalid, notFound } from './errors.ts';
import { cleanName, createFolder, EDITOR, requireNode, VIEWER } from './nodes.ts';
import { hasFeature, requireEmails, requireFeature } from './plan.ts';
import { openRequest } from './open-request.ts';
import { signedUrl } from './signed-link.ts';
import { cleanTaxId } from './taxid.ts';

const TODAY = "(now() at time zone 'America/Sao_Paulo')::date";
export type Contact = { taxId: string; contactName: string; contactEmail: string };

export function cleanItems(raw: string[]) {
  const items = [...new Set(raw.map((i) => i.normalize('NFC').replace(/\s+/g, ' ').trim()).filter(Boolean))];
  if (!items.length) throw invalid('Inclua ao menos um documento na lista.');
  if (items.length > 50 || items.some((i) => i.length > 200)) throw invalid('Use até 50 itens, com até 200 caracteres cada.');
  return items;
}

const taxIdTaken = (e: unknown): never => {
  if (isUniqueViolation(e)) throw conflict('Já existe um contato com esse CNPJ ou CPF.');
  throw e;
};

/** O acesso ao cliente é o acesso à pasta dele. */
async function requireClient(tx: Tx, id: string, min: number) {
  const { rows } = await tx.q('select * from clients where id = $1', [id]);
  if (!rows[0]) throw notFound();
  const folder = await requireNode(tx, rows[0].folder_id, min);
  return { ...rows[0], level: folder.level } as { id: string; name: string; folder_id: string; level: number; tax_id: string | null; contact_name: string; contact_email: string };
}

async function requireRequest(tx: Tx, id: string, min: number, lock = false) {
  const { rows } = await tx.q(`select * from requests where id = $1 ${lock ? 'for update' : ''}`, [id]);
  if (!rows[0]) throw notFound();
  const client = await requireClient(tx, rows[0].client_id, min);
  return { request: rows[0] as { id: string; client_id: string; folder_id: string; title: string; period: string; due: string; status: string; link_version: number; closed_at: Date | null }, client };
}

export async function createClient(tx: Tx, name: string, c: Contact) {
  const clean = cleanName(name);
  const taxId = cleanTaxId(c.taxId);
  const folderId = await createFolder(tx, null, clean);
  const { rows } = await tx.q('insert into clients (org_id, folder_id, name, tax_id, contact_name, contact_email) values ($1, $2, $3, $4, $5, $6) returning id',
    [tx.session.orgId, folderId, clean, taxId, c.contactName, c.contactEmail]).catch(taxIdTaken);
  return rows[0].id as string;
}

export async function updateContact(tx: Tx, id: string, c: Contact) {
  await requireClient(tx, id, EDITOR);
  await tx.q('update clients set tax_id = $2, contact_name = $3, contact_email = $4 where id = $1', [id, cleanTaxId(c.taxId), c.contactName, c.contactEmail]).catch(taxIdTaken);
}

const SUMMARY = `select r.id, r.title, r.period, r.due, r.status, r.client_id as "clientId", c.name as client,
  r.status = 'open' and r.due < ${TODAY} and bool_or(i.status in ('pending', 'rejected')) as late,
  count(*) as total,
  count(*) filter (where i.status = 'accepted') as accepted,
  count(*) filter (where i.status in ('sent', 'none')) as review
  from requests r join clients c on c.id = r.client_id join request_items i on i.request_id = r.id`;

export async function listRequests(tx: Tx) {
  const { rows } = await tx.q(`${SUMMARY}
    where c.id in (select c.id from clients c, node_access(c.folder_id) a where a.level >= $1 and not a.trashed)
      and (r.status = 'open' or (r.status = 'done' and r.closed_at > now() - interval '30 days'))
    group by r.id, c.name order by r.due, c.name`, [VIEWER]);
  return rows;
}

export async function listClients(tx: Tx) {
  const { rows } = await tx.q(`select c.id, c.name, c.contact_name as "contactName", c.contact_email as "contactEmail",
      (select count(*) from requests r where r.client_id = c.id and r.status = 'open') as open,
      (select count(*) from routines t where t.client_id = c.id and t.active) as routines
    from clients c, node_access(c.folder_id) a where a.level >= $1 and not a.trashed order by lower(c.name)`, [VIEWER]);
  return { clients: rows, canCreate: tx.role !== 'member' };
}

export async function clientDetails(tx: Tx, id: string) {
  const c = await requireClient(tx, id, VIEWER);
  const routines = await tx.q(`select id, title, items, due_day as "dueDay", active,
    (last_period + interval '2 months')::date as "nextOpens" from routines where client_id = $1 order by created_at`, [id]);
  const requests = await tx.q(`${SUMMARY} where r.client_id = $1 group by r.id, c.name order by r.period desc, r.created_at desc limit 60`, [id]);
  return {
    id, name: c.name, level: c.level, folderId: c.folder_id, taxId: c.tax_id ?? '', contactName: c.contact_name, contactEmail: c.contact_email,
    routines: routines.rows, requests: requests.rows, monthly: await hasFeature(tx.q, tx.session.orgId, 'monthlyRequests'),
  };
}

export async function createRequest(tx: Tx, clientId: string, r: { title: string; period: string; due: string; items: string[] }) {
  const client = await requireClient(tx, clientId, EDITOR);
  const { rows } = await tx.q(`select $1::date >= ${TODAY} as ok`, [r.due]);
  if (!rows[0].ok) throw invalid('O prazo precisa ser hoje ou uma data futura.');
  await requireEmails(tx.q, tx.session.orgId);
  return openRequest(tx.q, {
    orgId: tx.session.orgId, clientId, clientFolderId: client.folder_id, ownerId: tx.session.userId, routineId: null,
    title: r.title, period: `${r.period}-01`, due: r.due, items: cleanItems(r.items),
  });
}

/** Rotina mensal: no dia 1 abre a competência do mês anterior, com prazo no dia escolhido. */
export async function createRoutine(tx: Tx, clientId: string, r: { title: string; dueDay: number; items: string[] }) {
  await requireClient(tx, clientId, EDITOR);
  await requireFeature(tx.q, tx.session.orgId, 'monthlyRequests');
  // Se o prazo deste mês já passou, a primeira solicitação fica para o próximo ciclo.
  await tx.q(`insert into routines (org_id, client_id, owner_id, title, items, due_day, last_period)
    select $1, $2, $3, $4, $5, $6::int, (date_trunc('month', ${TODAY})
      - case when extract(day from ${TODAY}) > $6::int then interval '1 month' else interval '2 months' end)::date`,
    [tx.session.orgId, clientId, tx.session.userId, r.title, cleanItems(r.items), r.dueDay]);
}

/** Meses em que as rotinas ficaram paradas não são cobrados de uma vez. Sem id, vale para todas da conta. */
export const skipMissedMonths = (tx: Tx, id: string | null = null) => tx.q(`update routines set last_period = greatest(last_period, (date_trunc('month', ${TODAY})
    - case when extract(day from ${TODAY}) > due_day then interval '1 month' else interval '2 months' end)::date) where $1::uuid is null or id = $1`, [id]);

export async function setRoutineActive(tx: Tx, id: string, active: boolean) {
  const { rows } = await tx.q('select client_id, active from routines where id = $1', [id]);
  if (!rows[0]) throw notFound();
  await requireClient(tx, rows[0].client_id, EDITOR);
  if (active) await requireFeature(tx.q, tx.session.orgId, 'monthlyRequests');
  if (active && !rows[0].active) await skipMissedMonths(tx, id);
  await tx.q('update routines set active = $2 where id = $1', [id, active]);
}

export async function requestDetails(tx: Tx, id: string) {
  const { request: r, client } = await requireRequest(tx, id, VIEWER);
  const items = await tx.q(`select i.id, i.label, i.status, i.note,
    coalesce((select json_agg(json_build_object('id', n.id, 'name', n.name, 'scan', v.scan, 'size', v.size) order by f.created_at)
      from item_files f join nodes n on n.id = f.node_id join versions v on v.id = n.current_version_id where f.item_id = i.id and n.deleted_at is null), '[]') as files
    from request_items i where i.request_id = $1 order by i.position`, [id]);
  const emails = await tx.q('select id, kind, status, coalesce(sent_at, next_attempt_at) as at from emails where request_id = $1 order by created_at desc', [id]);
  return {
    id, title: r.title, period: r.period, due: r.due, status: r.status, folderId: r.folder_id,
    client: { id: client.id, name: client.name, contactName: client.contact_name, contactEmail: client.contact_email },
    level: client.level, items: items.rows, emails: emails.rows,
    link: client.level >= EDITOR && r.status !== 'cancelled' ? signedUrl('portal', id, r.link_version) : null,
  };
}

export async function reviewItem(tx: Tx, itemId: string, status: 'accepted' | 'rejected', note: string) {
  const found = await tx.q('select request_id from request_items where id = $1', [itemId]);
  if (!found.rows[0]) throw notFound();
  const { request } = await requireRequest(tx, found.rows[0].request_id, EDITOR, true);
  if (request.status === 'cancelled') throw conflict('Este pedido foi cancelado.');
  if (status === 'rejected' && !note) throw invalid('Explique ao contato o que precisa ser corrigido.');
  if (status === 'accepted') {
    const waiting = await tx.q(`select 1 from item_files f join nodes n on n.id = f.node_id join versions v on v.id = n.current_version_id
      where f.item_id = $1 and n.deleted_at is null and v.scan = 'pending' limit 1`, [itemId]);
    if (waiting.rowCount) throw conflict('O antivírus ainda está verificando os arquivos. Aguarde alguns instantes.');
  }
  const item = await tx.q('update request_items set status = $2, note = $3 where id = $1 returning label', [itemId, status, status === 'rejected' ? note : null]);
  await record(tx, status === 'accepted' ? 'item.accepted' : 'item.rejected', request.folder_id, { item: item.rows[0].label });

  const open = await tx.q("select 1 from request_items where request_id = $1 and status <> 'accepted' limit 1", [request.id]);
  if (!open.rowCount) await tx.q("update requests set status = 'done', closed_at = now() where id = $1", [request.id]);
  else if (request.status === 'done') await tx.q("update requests set status = 'open', closed_at = null where id = $1", [request.id]);
  if (status === 'rejected') {
    // Espera dez minutos para juntar outras devoluções da mesma conferência.
    await tx.q(`insert into emails (org_id, request_id, kind, next_attempt_at) values ($1, $2, 'rejected', now() + interval '10 minutes')
      on conflict do nothing`, [tx.session.orgId, request.id]);
  }
}

export async function cancelRequest(tx: Tx, id: string) {
  const { request } = await requireRequest(tx, id, EDITOR, true);
  if (request.status !== 'open') throw conflict('Só é possível cancelar um pedido aberto.');
  await tx.q("update requests set status = 'cancelled', closed_at = now() where id = $1", [id]);
  await record(tx, 'request.cancelled', request.folder_id);
}

/** Invalida o link atual. O novo segue nos próximos emails. */
export async function rotateLink(tx: Tx, id: string) {
  const { request } = await requireRequest(tx, id, EDITOR, true);
  await tx.q('update requests set link_version = link_version + 1 where id = $1', [id]);
  await record(tx, 'request.link_rotated', request.folder_id);
}
