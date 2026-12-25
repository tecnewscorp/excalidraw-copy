import { createHash } from 'node:crypto';
import type pg from 'pg';
import { deliver, PermanentMailError, renderMail, type Mail } from './mail.ts';
import { openRequest } from './open-request.ts';
import './pgtypes.ts';
import { portalUrl } from './portal-token.ts';
import { discard, readObject } from './storage.ts';

async function inTx<T>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    const r = await fn(c);
    await c.query('commit');
    return r;
  } catch (e) {
    await c.query('rollback');
    throw e;
  } finally {
    c.release();
  }
}

/** Calcula no servidor o SHA 256 de uma versão pendente. Devolve false se não havia trabalho. */
export function hashNextVersion(pool: pg.Pool) {
  return inTx(pool, async (c) => {
    const { rows } = await c.query(`select id, org_id, node_id, number, storage_key from versions
      where sha256 is null and hash_attempts < 10 order by hash_attempts, created_at limit 1 for update skip locked`);
    const v = rows[0];
    if (!v) return false;
    let sha256: string;
    try {
      const hash = createHash('sha256');
      for await (const chunk of await readObject(v.storage_key)) hash.update(chunk);
      sha256 = hash.digest('hex');
    } catch (e) {
      console.error(`hash falhou para a versão ${v.id}`, e);
      await c.query('update versions set hash_attempts = hash_attempts + 1 where id = $1', [v.id]);
      return true;
    }
    await c.query('update versions set sha256 = $2, hashed_at = now() where id = $1', [v.id, sha256]);
    await c.query("insert into events (org_id, node_id, type, data) values ($1, $2, 'version.hashed', $3)",
      [v.org_id, v.node_id, { version: v.number, sha256 }]);
    return true;
  });
}

/** Remove do storage as partes de um envio abandonado. */
export function expireNextUpload(pool: pg.Pool) {
  return inTx(pool, async (c) => {
    const { rows } = await c.query(`select id, storage_key, multipart_id from uploads
      where status = 'open' and expires_at < now() order by expires_at limit 1 for update skip locked`);
    if (!rows[0]) return false;
    await discard(rows[0].storage_key, rows[0].multipart_id);
    await c.query("update uploads set status = 'aborted' where id = $1", [rows[0].id]);
    return true;
  });
}

/** Abre a competência do mês anterior para a próxima rotina pendente. */
export function openNextRoutine(pool: pg.Pool, now = new Date()) {
  return inTx(pool, async (c) => {
    const { rows } = await c.query(`select t.*, c.folder_id, p.period::text, (p.period + interval '1 month' + (t.due_day - 1) * interval '1 day')::date::text as due
      from routines t join clients c on c.id = t.client_id,
        lateral (select (date_trunc('month', $1::timestamptz at time zone 'America/Sao_Paulo') - interval '1 month')::date as period) p
      where t.active and t.last_period < p.period and not is_trashed(c.folder_id)
      order by t.last_period limit 1 for update of t skip locked`, [now]);
    const t = rows[0];
    if (!t) return false;
    await openRequest(c.query.bind(c) as pg.PoolClient['query'], {
      orgId: t.org_id, clientId: t.client_id, clientFolderId: t.folder_id, ownerId: t.owner_id, routineId: t.id,
      title: t.title, period: t.period, due: t.due, items: t.items,
    });
    await c.query('update routines set last_period = $2 where id = $1', [t.id, t.period]);
    return true;
  });
}

/** Enfileira lembretes do dia. Cada etapa sai uma vez, em dia útil e horário comercial. */
export function queueReminders(pool: pg.Pool, now = new Date()) {
  return inTx(pool, async (c) => {
    const { rowCount } = await c.query(`
      with clock as (select $1::timestamptz at time zone 'America/Sao_Paulo' as t),
      stage as (
        select r.id, r.org_id, r.due - t::date as days from requests r, clock
        where r.status = 'open' and extract(isodow from t) < 6 and extract(hour from t) between 8 and 17
          and (r.created_at at time zone 'America/Sao_Paulo')::date < t::date
          and exists (select from request_items i where i.request_id = r.id and i.status in ('pending', 'rejected'))
      )
      insert into emails (org_id, request_id, kind)
      select org_id, id, case when days > 0 then 'before' when days = 0 then 'due' when days > -7 then 'late2' else 'late7' end
      from stage where days between 1 and 3 or days = 0 or days between -30 and -2
      on conflict do nothing`, [now]);
    return Boolean(rowCount);
  });
}

export function sendNextEmail(pool: pg.Pool, send: (m: Mail) => Promise<void> = deliver) {
  return inTx(pool, async (c) => {
    const { rows } = await c.query(`select e.id, e.kind, e.attempts, e.request_id, r.title, r.period, r.due, r.status, r.link_version, is_trashed(r.folder_id) as trashed,
        o.name as office, c.name as client, c.contact_name, c.contact_email, u.email as reply_to
      from emails e join requests r on r.id = e.request_id join clients c on c.id = r.client_id
        join organizations o on o.id = r.org_id left join users u on u.id = r.owner_id
      where e.status = 'queued' and e.next_attempt_at <= now() order by e.next_attempt_at limit 1 for update of e skip locked`);
    const e = rows[0];
    if (!e) return false;
    // Só cita o que ainda falta no momento do envio.
    const items = await c.query('select label, note from request_items where request_id = $1 and status = any($2) order by position',
      [e.request_id, e.kind === 'rejected' ? ['rejected'] : ['pending', 'rejected']]);
    if (e.status !== 'open' || e.trashed || !items.rowCount) {
      await c.query("update emails set status = 'skipped' where id = $1", [e.id]);
      return true;
    }
    try {
      await send({
        id: e.id, to: e.contact_email, replyTo: e.reply_to, fromName: e.office,
        ...renderMail({
          kind: e.kind, office: e.office, client: e.client, contactName: e.contact_name, title: e.title,
          period: e.period, due: e.due, items: items.rows, link: portalUrl(e.request_id, e.link_version),
        }),
      });
      await c.query("update emails set status = 'sent', sent_at = now() where id = $1", [e.id]);
    } catch (err) {
      console.error(`email ${e.id} falhou`, err instanceof Error ? err.message : err);
      const final = err instanceof PermanentMailError || e.attempts >= 7;
      await c.query("update emails set status = $2, attempts = attempts + 1, next_attempt_at = now() + power(2, attempts) * interval '1 minute' where id = $1",
        [e.id, final ? 'failed' : 'queued']);
    }
    return true;
  });
}
