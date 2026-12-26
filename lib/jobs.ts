import { createHash } from 'node:crypto';
import type pg from 'pg';
import { PRODUCT } from './brand.ts';
import { openScanner, type Scanner, type Verdict } from './antivirus.ts';
import { deliver, PermanentMailError, renderInvite, renderLogin, renderSignup, renderMail, type Mail, type MailKind } from './mail.ts';
import { openRequest } from './open-request.ts';
import './pgtypes.ts';
import { PLANS, type PlanId } from './plan.ts';
import { signedUrl } from './signed-link.ts';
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

/** Lê uma versão nova uma única vez para calcular o SHA 256 e passar pelo antivírus. */
export function inspectNextVersion(pool: pg.Pool, scanner: (size: number) => Scanner = openScanner) {
  return inTx(pool, async (c) => {
    const { rows } = await c.query(`select v.id, v.org_id, v.node_id, v.number, v.storage_key, v.size, v.sha256, n.name
      from versions v join nodes n on n.id = v.node_id
      where v.scan = 'pending' and v.inspect_after <= now() order by v.inspect_after limit 1 for update of v skip locked`);
    const v = rows[0];
    if (!v) return false;
    let sha256: string, verdict: Verdict;
    try {
      const hash = createHash('sha256');
      const scan = scanner(v.size);
      for await (const chunk of await readObject(v.storage_key)) {
        hash.update(chunk);
        await scan.write(chunk);
      }
      verdict = await scan.end();
      sha256 = hash.digest('hex');
      if (v.sha256 && v.sha256 !== sha256) throw new Error('conteúdo difere do hash registrado');
    } catch (e) {
      // O arquivo continua bloqueado até uma verificação dar certo.
      console.error(`verificação falhou para a versão ${v.id}`, e instanceof Error ? e.message : e);
      await c.query(`update versions set hash_attempts = hash_attempts + 1,
        inspect_after = now() + least(power(2, least(hash_attempts, 10)), 60) * interval '1 minute' where id = $1`, [v.id]);
      return true;
    }
    await c.query('update versions set sha256 = $2, hashed_at = coalesce(hashed_at, now()), scan = $3, scan_detail = $4 where id = $1',
      [v.id, sha256, verdict.status, verdict.detail]);
    const log = (type: string, data: object) =>
      c.query('insert into events (org_id, node_id, type, data) values ($1, $2, $3, $4)', [v.org_id, v.node_id, type, { version: v.number, ...data }]);
    if (!v.sha256) await log('version.hashed', { sha256 });
    if (verdict.status === 'infected') {
      await log('version.infected', { signature: verdict.detail });
      // Veio do portal: devolve o documento e avisa o cliente.
      const item = await c.query(`update request_items i set status = 'rejected', note = $2
        from item_files f, requests r where f.node_id = $1 and i.id = f.item_id and r.id = i.request_id and r.status = 'open' and i.status = 'sent'
        returning i.request_id`, [v.node_id, `O antivírus bloqueou "${v.name}". Envie uma cópia segura do documento.`]);
      if (item.rows[0]) {
        await c.query(`insert into emails (org_id, request_id, kind, next_attempt_at) values ($1, $2, 'rejected', now() + interval '10 minutes')
          on conflict do nothing`, [v.org_id, item.rows[0].request_id]);
      }
    }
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

/** Remove do storage o que foi excluído definitivamente. Repete até conseguir. */
export function deleteNextObject(pool: pg.Pool, remove = discard) {
  return inTx(pool, async (c) => {
    const { rows: [d] } = await c.query('select storage_key, multipart_id from deletions where next_attempt_at <= now() order by next_attempt_at limit 1 for update skip locked');
    if (!d) return false;
    try {
      await remove(d.storage_key, d.multipart_id);
      await c.query('delete from deletions where storage_key = $1', [d.storage_key]);
    } catch (e) {
      console.error(`exclusão no storage falhou para ${d.storage_key}`, e instanceof Error ? e.message : e);
      await c.query("update deletions set attempts = attempts + 1, next_attempt_at = now() + least(power(2, least(attempts, 10)), 60) * interval '1 minute' where storage_key = $1", [d.storage_key]);
    }
    return true;
  });
}

/** Abre a competência do mês anterior para a próxima rotina pendente. No plano grátis as rotinas ficam paradas. */
export function openNextRoutine(pool: pg.Pool, now = new Date()) {
  return inTx(pool, async (c) => {
    const { rows } = await c.query(`select t.*, c.folder_id, p.period::text, (p.period + interval '1 month' + (t.due_day - 1) * interval '1 day')::date::text as due
      from routines t join clients c on c.id = t.client_id,
        lateral (select (date_trunc('month', $1::timestamptz at time zone 'America/Sao_Paulo') - interval '1 month')::date as period) p
      where t.active and (select plan <> 'free' from organizations where id = t.org_id) and t.last_period < p.period and not is_trashed(c.folder_id)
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

/** Monta o email no momento do envio. Devolve null se ele perdeu o sentido. */
async function compose(c: pg.PoolClient, e: { id: string; kind: string; request_id: string | null; login_id: string | null; invite_id: string | null; signup_id: string | null }): Promise<Mail | null> {
  if (e.signup_id) {
    const { rows: [s] } = await c.query('select name, email from signups where id = $1 and used_at is null and expires_at > now()', [e.signup_id]);
    return s ? { id: e.id, to: s.email, replyTo: null, fromName: PRODUCT, ...renderSignup(s.name, signedUrl('signup', e.signup_id)) } : null;
  }
  if (e.login_id) {
    const { rows: [l] } = await c.query(`select u.name, u.email from login_links l join users u on u.id = l.user_id
      where l.id = $1 and l.used_at is null and l.expires_at > now()`, [e.login_id]);
    return l ? { id: e.id, to: l.email, replyTo: null, fromName: PRODUCT, ...renderLogin(l.name, signedUrl('login', e.login_id)) } : null;
  }
  if (e.invite_id) {
    const { rows: [i] } = await c.query(`select i.name, i.email, o.name as office, u.name as inviter, u.email as reply_to
      from invites i join organizations o on o.id = i.org_id left join users u on u.id = i.created_by
      where i.id = $1 and i.accepted_at is null and i.expires_at > now()`, [e.invite_id]);
    return i ? { id: e.id, to: i.email, replyTo: i.reply_to, fromName: i.office, ...renderInvite(i, signedUrl('invite', e.invite_id)) } : null;
  }
  const { rows: [r] } = await c.query(`select r.title, r.period, r.due, r.status, r.link_version, is_trashed(r.folder_id) as trashed,
      o.name as office, c.name as client, c.contact_name, c.contact_email, u.email as reply_to
    from requests r join clients c on c.id = r.client_id join organizations o on o.id = r.org_id
      left join memberships m on m.org_id = r.org_id and m.user_id = r.owner_id left join users u on u.id = m.user_id
    where r.id = $1`, [e.request_id]);
  // Só cita o que ainda falta.
  const items = await c.query('select label, note from request_items where request_id = $1 and status = any($2) order by position',
    [e.request_id, e.kind === 'rejected' ? ['rejected'] : ['pending', 'rejected']]);
  if (r.status !== 'open' || r.trashed || !items.rowCount) return null;
  return {
    id: e.id, to: r.contact_email, replyTo: r.reply_to, fromName: r.office,
    ...renderMail({
      kind: e.kind as MailKind, office: r.office, client: r.client, contactName: r.contact_name, title: r.title,
      period: r.period, due: r.due, items: items.rows, link: signedUrl('portal', e.request_id!, r.link_version),
    }),
  };
}

export function sendNextEmail(pool: pg.Pool, send: (m: Mail) => Promise<void> = deliver) {
  return inTx(pool, async (c) => {
    // Quem espera para entrar passa na frente dos lembretes.
    const { rows } = await c.query(`select id, org_id, kind, attempts, request_id, login_id, invite_id, signup_id from emails
      where status = 'queued' and next_attempt_at <= now() order by coalesce(login_id, signup_id) is null, next_attempt_at limit 1 for update skip locked`);
    const e = rows[0];
    if (!e) return false;
    // Lembretes e rotinas não passam pela tela: o teto do plano também vale aqui.
    if (e.org_id) {
      const { rows: [o] } = await c.query(`select plan, (select count(*) from emails where org_id = o.id and sent_at > now() - interval '1 day') as sent
        from organizations o where id = $1`, [e.org_id]);
      const plan = o.plan as PlanId;
      if (plan !== 'pilot' && o.sent >= PLANS[plan].emailsPerDay) {
        await c.query("update emails set next_attempt_at = now() + interval '1 hour' where id = $1", [e.id]);
        return true;
      }
    }
    const mail = await compose(c, e);
    if (!mail) {
      await c.query("update emails set status = 'skipped' where id = $1", [e.id]);
      return true;
    }
    try {
      await send(mail);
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

export async function purgeExpired(pool: pg.Pool) {
  await pool.query("delete from sessions where expires_at < now()");
  await pool.query("delete from signups where expires_at < now() - interval '1 day'");
  await pool.query("delete from login_links where expires_at < now() - interval '1 day'");
  return false;
}
