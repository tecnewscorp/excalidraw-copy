import { expect, test } from 'vitest';
import { sendNextEmail } from '../lib/jobs.ts';
import type { Mail } from '../lib/mail.ts';
import { createFolder, listFolder } from '../lib/nodes.ts';
import { FREE, spaceOf } from '../lib/plan.ts';
import { createClient, createRequest } from '../lib/requests.ts';
import { signup } from '../lib/schemas.ts';
import { acceptInvite, confirmLogin, confirmSignup, readSession, requestSignup, sessionOrgs } from '../lib/session.ts';
import { invite, listTeam, removeMember } from '../lib/team.ts';
import { abortUpload, beginUpload } from '../lib/uploads.ts';
import { pool, withPortal } from '../lib/db.ts';
import { beginPortalUpload } from '../lib/portal.ts';
import { signedUrl } from '../lib/signed-link.ts';
import { admin, as, newOrg, spec, workerPool } from './helpers.ts';

const status = (s: number) => expect.objectContaining({ status: s });
let n = 0;
const fresh = () => `novo${++n}.${Date.now()}@example.com`;
const ask = (email: string, org = 'Minha Empresa') => requestSignup({ email, name: 'Lia', org, source: 'share' });
async function outbox(to: string) {
  const sent: Mail[] = [];
  while (await sendNextEmail(workerPool, async (m) => { if (m.to === to) sent.push(m); }));
  return sent;
}
const linkIn = (m: Mail) => /https?:\/\/\S+/.exec(m.text)![0].split('/').pop()!;
const count = async (sql: string, ...args: unknown[]) => Number((await admin.query(sql, args)).rows[0].count);
async function account() {
  const email = fresh();
  await ask(email);
  const token = await confirmSignup(linkIn((await outbox(email))[0]!));
  return { email, token, session: (await readSession(token))! };
}
const file = (name: string, size: number) => ({ ...spec(null, name, Buffer.alloc(0)), size });

test('a conta só nasce depois de confirmar o email, uma vez', async () => {
  const email = fresh();
  await ask(email.toUpperCase());
  expect(await count('select count(*) from users where email = $1', email)).toBe(0);
  const mail = (await outbox(email))[0]!;
  expect(mail.subject).toContain('Confirme');
  const link = linkIn(mail);
  const r = await Promise.allSettled([confirmSignup(link), confirmSignup(link)]);
  const token = (r.find((x) => x.status === 'fulfilled') as PromiseFulfilledResult<string>).value;
  expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
  const session = (await readSession(token))!;
  expect(await as(session, async (tx) => tx.role)).toBe('owner');
  expect(await sessionOrgs(token)).toMatchObject([{ name: 'Minha Empresa' }]);
  expect(await as(session, listFolder, null)).toMatchObject({ items: [] });
  await as(session, createFolder, null, 'Primeira');
  expect((await admin.query("select data from events where org_id = $1 and type = 'org.created'", [session.orgId])).rows).toEqual([{ data: { source: 'share' } }]);
});

test('quem já tem conta recebe um link de entrada, sem segunda organização', async () => {
  const { email, session } = await account();
  await ask(email, 'Outra');
  const mails = await outbox(email);
  expect(mails.map((m) => m.subject)).toEqual([expect.stringContaining('Seu acesso')]);
  expect(await readSession(await confirmLogin(linkIn(mails[0]!)))).toEqual(session);
});

test('dois pedidos antes de confirmar abrem uma organização só', async () => {
  const email = fresh();
  await ask(email, 'A'); await ask(email, 'B');
  const links = (await outbox(email)).map(linkIn);
  expect(links).toHaveLength(2);
  const tokens = await Promise.all(links.map(confirmSignup));
  const orgs = await Promise.all(tokens.map(async (t) => (await readSession(t))!.orgId));
  expect(orgs[0]).toBe(orgs[1]);
  expect(await sessionOrgs(tokens[0]!)).toHaveLength(1);
});

test('limite por hora, link vencido, adulterado ou de outra finalidade', async () => {
  const email = fresh();
  for (let i = 0; i < 8; i++) await ask(email);
  const links = (await outbox(email)).map(linkIn);
  expect(links).toHaveLength(5);
  await expect(confirmLogin(links[0]!)).rejects.toEqual(status(410));
  await expect(acceptInvite(links[0]!)).rejects.toEqual(status(410));
  await expect(confirmSignup(`${links[0]!.split('.')[0]}.${'A'.repeat(43)}`)).rejects.toEqual(status(410));
  await admin.query('update signups set expires_at = now() where email = $1', [email]);
  await expect(confirmSignup(links[0]!)).rejects.toEqual(status(410));
  await expect(pool.query('select * from signups')).rejects.toThrow(/permission denied/);
});

test('quem saiu de uma equipe consegue abrir a própria conta', async () => {
  const { owner, member } = await newOrg();
  const email = (await admin.query('select email from users where id = $1', [member.userId])).rows[0].email as string;
  await as(owner, removeMember, member.userId);
  await ask(email, 'Nova casa');
  const session = (await readSession(await confirmSignup(linkIn((await outbox(email))[0]!))))!;
  expect(session.userId).toBe(member.userId);
  expect(session.orgId).not.toBe(owner.orgId);
});

test('nomes não carregam endereços para dentro dos emails', () => {
  const ok = (org: string) => signup.safeParse({ name: 'Lia', org, email: 'a@b.com', source: 'direct' }).success;
  for (const good of ['Padaria São João Ltda.', 'S.A. Têxtil', 'Dr. Lima & Filhos', 'Ação 2.0']) expect(ok(good), good).toBe(true);
  for (const bad of ['Clique em golpe.com', 'https://x', 'www.golpe.com.br', 'fale@x', 'a\nb', '<b>', ' ', 'x'.repeat(121)]) expect(ok(bad), bad).toBe(false);
});

test('plano grátis: teto de espaço vale para envios em aberto e simultâneos', async () => {
  const { session } = await account();
  const half = Math.floor(FREE.space * 0.6);
  const r = await Promise.allSettled([as(session, beginUpload, file('a.bin', half)), as(session, beginUpload, file('b.bin', half))]);
  expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect(r.find((x) => x.status === 'rejected')).toMatchObject({ reason: { status: 413 } });
  const { id } = (r.find((x) => x.status === 'fulfilled') as PromiseFulfilledResult<{ id: string }>).value;
  expect(await as(session, (tx) => spaceOf(tx.q, session.orgId))).toEqual({ used: half, limit: FREE.space });
  await as(session, abortUpload, id); // desistir devolve o espaço
  await as(session, beginUpload, file('c.bin', FREE.space));
  await as(session, beginUpload, file('c.bin', FREE.space)); // retomar o mesmo envio não conta duas vezes
  await expect(as(session, beginUpload, file('d.txt', 1))).rejects.toEqual(status(413));
  // Outra conta não é afetada, e o plano pilot não tem teto.
  const pilot = await newOrg();
  await as(pilot.owner, beginUpload, file('e.bin', FREE.space + 1));
  expect(await as(pilot.owner, (tx) => spaceOf(tx.q, pilot.orgId))).toBeNull();
});

test('o teto também vale para quem envia por um pedido', async () => {
  const { session } = await account();
  const client = await as(session, createClient, 'Contato', { taxId: '', contactName: 'C', contactEmail: 'c@example.com' });
  const due = new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10);
  const request = await as(session, createRequest, client, { title: 'T', period: '2026-12', due, items: ['Doc'] });
  await as(session, beginUpload, file('cheio.bin', FREE.space));
  const item = (await admin.query('select id from request_items where request_id = $1', [request])).rows[0].id as string;
  const token = signedUrl('portal', request).split('/p/')[1]!;
  await expect(withPortal(token, (tx) => beginPortalUpload(tx, item, file('x.pdf', 10)))).rejects.toMatchObject({ status: 413, message: expect.stringContaining('Avise a pessoa') });
});

test('plano grátis: teto diário de emails na tela e na fila', async () => {
  const { session } = await account();
  for (let i = 0; i < 25; i++) for (const s of ['a', 'b']) await as(session, invite, { name: 'X', email: `${s}${i}.${session.orgId}@example.com`, role: 'member' }).catch(() => {});
  await expect(as(session, invite, { name: 'X', email: `z.${session.orgId}@example.com`, role: 'member' })).rejects.toEqual(status(409));
  expect((await as(session, listTeam)).invites).toHaveLength(50);
  // Um email que não passou pela tela espera, sem travar a fila dos outros.
  await outbox('ninguem');
  await admin.query("insert into emails (org_id, invite_id, kind) select org_id, id, 'team' from invites where org_id = $1 limit 1", [session.orgId]);
  await outbox('ninguem');
  expect(await count("select count(*) from emails where org_id = $1 and status = 'sent'", session.orgId)).toBe(50);
  expect(await count("select count(*) from emails where org_id = $1 and status = 'queued' and next_attempt_at > now()", session.orgId)).toBe(1);
});
