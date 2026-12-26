import type pg from 'pg';
import { record, type Tx } from './db.ts';
import { AppError, conflict, forbidden } from './errors.ts';
import { billingOpen, monthly, partial, spaceOf, type PlanId } from './plan.ts';
import { skipMissedMonths } from './requests.ts';

type Subscription = { periodEnd: Date; nextPacks: number; canceling: boolean; daysLeft: number; days: number };

const read = async (tx: Tx, lock = '') => (await tx.q(`select period_end as "periodEnd", next_packs as "nextPacks", cancel_at_end as canceling,
    greatest(ceil(extract(epoch from period_end - now()) / 86400), 0)::int as "daysLeft",
    round(extract(epoch from period_end - period_start) / 86400)::int as days
  from subscriptions ${lock}`)).rows[0] as Subscription | undefined;

export async function billing(tx: Tx) {
  if (tx.role === 'member') throw new AppError(403, 'Só quem administra a conta vê o plano.');
  const { rows: [org] } = await tx.q('select plan, packs from organizations');
  const { rows: charges } = await tx.q('select id, reason, amount, packs, created_at as "createdAt" from charges order by created_at desc limit 24');
  return {
    plan: org.plan as PlanId, packs: org.packs as number, space: await spaceOf(tx.q, tx.session.orgId),
    subscription: (await read(tx)) ?? null, charges, open: billingOpen(), canChange: tx.role === 'owner',
  };
}

function requireOwner(tx: Tx) {
  if (tx.role !== 'owner') throw forbidden();
  if (!billingOpen()) throw new AppError(503, 'A assinatura ainda não está disponível.');
}

async function requireSubscription(tx: Tx) {
  requireOwner(tx);
  const s = await read(tx, 'for update');
  if (!s) throw conflict('Esta conta não tem uma assinatura ativa.');
  return s;
}

/** Nunca cobra um valor diferente do que a pessoa viu ao confirmar. */
function requireSeen(seen: number, amount: number) {
  if (seen !== amount) throw conflict('O valor mudou desde que você abriu esta página. Recarregue e confira.');
}

const charge = (tx: Tx, reason: 'start' | 'space', amount: number, packs: number) => tx.q(`insert into charges (org_id, reason, amount, packs, period_end)
  select org_id, $1, $2, $3, period_end from subscriptions`, [reason, amount, packs]);

export async function subscribe(tx: Tx, packs: number, seen: number) {
  requireOwner(tx);
  requireSeen(seen, monthly(packs));
  // A chave primária faz o segundo clique simultâneo esperar e desistir.
  const { rowCount } = await tx.q('insert into subscriptions (org_id, next_packs) values ($1, $2) on conflict do nothing', [tx.session.orgId, packs]);
  if (!rowCount) throw conflict('Esta conta já tem uma assinatura.');
  const changed = await tx.q("update organizations set plan = 'pro', packs = $1 where plan = 'free'", [packs]);
  if (!changed.rowCount) throw conflict('Esta conta já usa o sistema sem limites.');
  await charge(tx, 'start', monthly(packs), packs);
  await skipMissedMonths(tx);
  await record(tx, 'plan.started', null, { packs });
}

/** Aumentar vale na hora e paga os dias que faltam. Diminuir vale na renovação, sem devolução. */
export async function setPacks(tx: Tx, packs: number, seen: number) {
  const s = await requireSubscription(tx);
  if (s.canceling) throw conflict('A assinatura está cancelada. Retome antes de mudar o espaço.');
  const { rows: [org] } = await tx.q('select packs from organizations');
  const added = Math.max(packs - org.packs, 0);
  const amount = partial(added, s.daysLeft, s.days);
  requireSeen(seen, amount);
  await tx.q('update subscriptions set next_packs = $1', [packs]);
  if (added) {
    await tx.q('update organizations set packs = $1', [packs]);
    await charge(tx, 'space', amount, packs);
  }
  await record(tx, 'plan.space', null, { from: org.packs, to: packs });
}

/** Cancelar mantém tudo até o fim do período pago. */
export async function setCanceling(tx: Tx, canceling: boolean) {
  const s = await requireSubscription(tx);
  if (s.canceling === canceling) return;
  await tx.q('update subscriptions set cancel_at_end = $1', [canceling]);
  await record(tx, canceling ? 'plan.canceled' : 'plan.resumed', null);
}

/** Renova ou encerra a próxima assinatura vencida. Encerrar nunca apaga arquivos. */
export async function renewNext(pool: pg.Pool, now = new Date()) {
  if (!billingOpen()) return false;
  const c = await pool.connect();
  try {
    await c.query('begin');
    const { rows: [s] } = await c.query(`select org_id, next_packs, cancel_at_end from subscriptions
      where period_end <= $1 order by period_end limit 1 for update skip locked`, [now]);
    if (s?.cancel_at_end) {
      await c.query('delete from subscriptions where org_id = $1', [s.org_id]);
      await c.query("update organizations set plan = 'free', packs = 0 where id = $1", [s.org_id]);
      await c.query("insert into events (org_id, type) values ($1, 'plan.ended')", [s.org_id]);
    } else if (s) {
      await c.query(`update subscriptions set cycle = cycle + 1, period_start = period_end,
        period_end = started_at + (cycle + 1) * interval '1 month' where org_id = $1`, [s.org_id]);
      await c.query('update organizations set packs = $2 where id = $1', [s.org_id, s.next_packs]);
      await c.query(`insert into charges (org_id, reason, amount, packs, period_end)
        select org_id, 'renewal', $2, $3, period_end from subscriptions where org_id = $1`, [s.org_id, monthly(s.next_packs), s.next_packs]);
    }
    await c.query('commit');
    return Boolean(s);
  } catch (e) {
    await c.query('rollback');
    throw e;
  } finally {
    c.release();
  }
}

