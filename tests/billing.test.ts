import { afterEach, expect, test } from 'vitest';
import { billing, renewNext, setCanceling, setPacks, subscribe } from '../lib/billing.ts';
import { openNextRoutine } from '../lib/jobs.ts';
import { monthly, PACK, partial, PLANS, spaceOf } from '../lib/plan.ts';
import { clientDetails, createClient, createRoutine, setRoutineActive } from '../lib/requests.ts';
import { createShare, listShares, viewShare } from '../lib/shares.ts';
import { beginUpload } from '../lib/uploads.ts';
import { admin, as, newOrg, upload, workerPool } from './helpers.ts';

const status = (s: number) => expect.objectContaining({ status: s });
const file = (name: string, size: number) => ({ parentId: null, name, size, mime: 'text/plain', lastModified: 1 });
async function freeOrg() {
  const o = await newOrg();
  await admin.query("update organizations set plan = 'free' where id = $1", [o.orgId]);
  return o;
}
const limit = async (o: Awaited<ReturnType<typeof newOrg>>) => (await as(o.owner, (tx) => spaceOf(tx.q, o.orgId)))?.limit;
/** Finge que o período terminou e deixa o worker trabalhar. */
async function endPeriod(orgId: string) {
  await admin.query("update subscriptions set started_at = started_at - interval '1 month 1 minute', period_start = period_start - interval '1 month 1 minute', period_end = now() - interval '1 minute' where org_id = $1", [orgId]);
  while (await renewNext(workerPool));
}
afterEach(() => { process.env.BILLING = 'simulated'; });

test('assinar libera espaço e funções, e cobra uma vez só', async () => {
  const o = await freeOrg();
  await expect(as(o.owner, subscribe, 1, 1)).rejects.toEqual(status(409)); // valor diferente do mostrado
  const r = await Promise.allSettled([as(o.owner, subscribe, 1, monthly(1)), as(o.owner, subscribe, 1, monthly(1))]);
  expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
  const b = await as(o.owner, billing);
  expect(b).toMatchObject({ plan: 'pro', packs: 1, subscription: { nextPacks: 1, canceling: false } });
  expect(b.charges).toMatchObject([{ reason: 'start', amount: 8800, packs: 1 }]);
  expect(await limit(o)).toBe(PLANS.pro.space + PACK.space);
  await as(o.owner, beginUpload, file('grande.bin', PLANS.free.space + 1));
});

test('só titular assina; equipe nem vê; sem provedor ninguém assina', async () => {
  const o = await freeOrg(), boss = await o.join('admin');
  await expect(as(o.member, billing)).rejects.toEqual(status(403));
  expect((await as(boss, billing)).canChange).toBe(false);
  for (const s of [boss, o.member]) await expect(as(s, subscribe, 0, monthly(0))).rejects.toEqual(status(403));
  for (const v of [undefined, '', 'true']) {
    if (v === undefined) delete process.env.BILLING; else process.env.BILLING = v;
    await expect(as(o.owner, subscribe, 0, monthly(0))).rejects.toEqual(status(503));
  }
  expect((await as(o.owner, billing)).plan).toBe('free');
  process.env.BILLING = 'simulated';
  const pilot = await newOrg();
  await expect(as(pilot.owner, subscribe, 0, monthly(0))).rejects.toEqual(status(409));
  expect(await as(pilot.owner, billing)).toMatchObject({ plan: 'pilot', subscription: null, charges: [] });
});

test('uma conta não vê nem altera a assinatura de outra', async () => {
  const a = await freeOrg(), b = await freeOrg();
  await as(a.owner, subscribe, 0, monthly(0));
  expect(await as(b.owner, billing)).toMatchObject({ plan: 'free', subscription: null, charges: [] });
  await expect(as(b.owner, setCanceling, true)).rejects.toEqual(status(409));
  await as(b.owner, async (tx) => { await tx.q("update organizations set plan = 'free'"); });
  expect((await as(a.owner, billing)).plan).toBe('pro');
});

test('mais espaço vale na hora pelos dias que faltam; menos, só na renovação', async () => {
  const o = await freeOrg();
  await as(o.owner, subscribe, 0, monthly(0));
  await admin.query("update subscriptions set period_start = now() - interval '20 days', period_end = now() + interval '10 days' where org_id = $1", [o.orgId]);
  const s = (await as(o.owner, billing)).subscription!;
  expect([s.daysLeft, s.days]).toEqual([10, 30]);
  const amount = partial(2, s.daysLeft, s.days);
  expect(amount).toBe(1933);
  await expect(as(o.owner, setPacks, 2, 0)).rejects.toEqual(status(409));
  await as(o.owner, setPacks, 2, amount);
  expect(await limit(o)).toBe(PLANS.pro.space + 2 * PACK.space);
  await as(o.owner, setPacks, 1, 0);
  await as(o.owner, setPacks, 2, 0); // voltar atrás não cobra de novo o que já foi pago
  await as(o.owner, setPacks, 1, 0);
  expect(await limit(o)).toBe(PLANS.pro.space + 2 * PACK.space);
  await endPeriod(o.orgId);
  expect(await limit(o)).toBe(PLANS.pro.space + PACK.space);
  expect((await as(o.owner, billing)).charges.map((c) => [c.reason, c.amount])).toEqual([['renewal', monthly(1)], ['space', 1933], ['start', monthly(0)]]);
});

test('renova sempre no dia da assinatura, mesmo depois de fevereiro', async () => {
  const o = await freeOrg();
  await as(o.owner, subscribe, 0, monthly(0));
  await admin.query("update subscriptions set started_at = '2027-01-31 12:00Z', period_start = '2027-01-31 12:00Z', period_end = '2027-02-28 12:00Z' where org_id = $1", [o.orgId]);
  while (await renewNext(workerPool, new Date('2027-03-01T00:00Z')));
  const { rows: [s] } = await admin.query("select to_char(period_end at time zone 'UTC', 'MM-DD') as d, cycle from subscriptions where org_id = $1", [o.orgId]);
  expect(s).toEqual({ d: '03-31', cycle: 2 });
});

test('cancelar mantém até o fim, volta ao grátis sem apagar nada e dá para assinar de novo', async () => {
  const o = await freeOrg();
  await as(o.owner, subscribe, 1, monthly(1));
  const f = await upload(o.owner, null, 'f.txt', Buffer.from('f'));
  const { url } = await as(o.owner, createShare, f.nodeId, { days: null, password: 'girassol' });
  await as(o.owner, setCanceling, true);
  await expect(as(o.owner, setPacks, 3, 0)).rejects.toEqual(status(409));
  await as(o.owner, setCanceling, false); await as(o.owner, setCanceling, true);
  expect(await limit(o)).toBe(PLANS.pro.space + PACK.space);
  await admin.query('update versions set size = $2 where node_id = $1', [f.nodeId, PLANS.free.space + 1]);
  await endPeriod(o.orgId);
  expect(await as(o.owner, billing)).toMatchObject({ plan: 'free', packs: 0, subscription: null, space: { limit: PLANS.free.space }, charges: [{ reason: 'start' }] });
  await expect(as(o.owner, beginUpload, file('novo.txt', 1))).rejects.toEqual(status(413));
  // O link antigo continua pedindo senha.
  expect(await viewShare(url.split('/s/')[1]!, undefined, null)).toEqual({ locked: true });
  await as(o.owner, subscribe, 0, monthly(0));
  await as(o.owner, beginUpload, file('novo.txt', 1));
});

test('senha em link é do plano pago; link comum é de todos', async () => {
  const o = await freeOrg();
  const f = await upload(o.owner, null, 'f.txt', Buffer.from('f'));
  await expect(as(o.owner, createShare, f.nodeId, { days: 7, password: 'girassol' })).rejects.toEqual(status(402));
  await as(o.owner, createShare, f.nodeId, { days: 7, password: '' });
  expect(await as(o.owner, listShares, f.nodeId)).toMatchObject({ canPassword: false, shares: [{ password: false }] });
});

test('pedidos automáticos param no grátis e voltam sem cobrar meses parados', async () => {
  const o = await freeOrg();
  const client = await as(o.owner, createClient, 'Contato', { taxId: '', contactName: 'C', contactEmail: 'c@example.com' });
  const routine = { title: 'Mensal', dueDay: 28, items: ['Doc'] };
  await expect(as(o.owner, createRoutine, client, routine)).rejects.toEqual(status(402));
  await as(o.owner, subscribe, 0, monthly(0));
  await as(o.owner, createRoutine, client, routine);
  await as(o.owner, setCanceling, true);
  await endPeriod(o.orgId);
  await admin.query("update routines set last_period = '2020-01-01' where client_id = $1", [client]);
  const requests = async () => (await admin.query('select count(*)::int as n from requests where client_id = $1', [client])).rows[0].n;
  while (await openNextRoutine(workerPool));
  expect(await requests()).toBe(0);
  const d = await as(o.owner, clientDetails, client);
  expect(d.monthly).toBe(false);
  await as(o.owner, setRoutineActive, d.routines[0].id, false); // pausar é sempre permitido
  await expect(as(o.owner, setRoutineActive, d.routines[0].id, true)).rejects.toEqual(status(402));
  await admin.query('update routines set active = true where client_id = $1', [client]);
  await as(o.owner, subscribe, 0, monthly(0));
  const { rows: [r] } = await admin.query("select last_period > current_date - interval '3 months' as recent from routines where client_id = $1", [client]);
  expect(r.recent).toBe(true);
});
