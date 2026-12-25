import { createServer, type AddressInfo } from 'node:net';
import { afterEach, expect, test } from 'vitest';
import { openScanner, parseReply, SCAN_MAX_SIZE } from '../lib/antivirus.ts';
import { pool, withTenant } from '../lib/db.ts';
import { inspectNextVersion, sendNextEmail } from '../lib/jobs.ts';
import type { Mail } from '../lib/mail.ts';
import { details, listFolder } from '../lib/nodes.ts';
import { acceptInvite, confirmLogin, endSession, inviteInfo, readSession, requestLogin, sessionOrgs, switchOrg } from '../lib/session.ts';
import { cancelInvite, invite, listTeam, removeMember, setRole } from '../lib/team.ts';
import { downloadUrl } from '../lib/uploads.ts';
import { admin, as, inspectAll, newOrg, upload, workerPool } from './helpers.ts';

const status = (s: number) => expect.objectContaining({ status: s });
const emailOf = async (id: string) => (await admin.query('select email from users where id = $1', [id])).rows[0].email as string;
async function outbox(to: string) {
  const sent: Mail[] = [];
  while (await sendNextEmail(workerPool, async (m) => { if (m.to === to) sent.push(m); }));
  return sent;
}
const linkIn = (m: Mail) => /https?:\/\/\S+/.exec(m.text)![0].split('/').pop()!;

test('entrar por email: uso único, sessão revogável', async () => {
  const { owner } = await newOrg();
  const email = await emailOf(owner.userId);
  await requestLogin(email.toUpperCase());
  const [mail] = await outbox(email);
  const token = await confirmLogin(linkIn(mail!));
  expect(await readSession(token)).toEqual(owner);
  await expect(confirmLogin(linkIn(mail!))).rejects.toEqual(status(410));
  expect(JSON.stringify((await admin.query('select * from sessions where user_id = $1', [owner.userId])).rows)).not.toContain(token);
  await endSession(token);
  expect(await readSession(token)).toBeNull();
  expect(await readSession('x')).toBeNull();
});

test('dois cliques simultâneos no link abrem só uma sessão', async () => {
  const { owner } = await newOrg();
  const email = await emailOf(owner.userId);
  await requestLogin(email);
  const link = linkIn((await outbox(email))[0]!);
  const r = await Promise.allSettled([confirmLogin(link), confirmLogin(link), confirmLogin(link)]);
  expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
});

test('link vencido, adulterado ou de outra finalidade não entra', async () => {
  const { owner } = await newOrg();
  const email = await emailOf(owner.userId);
  await requestLogin(email);
  const link = linkIn((await outbox(email))[0]!);
  for (const bad of ['', 'x', `${link}x`, `${link.split('.')[0]}.${'A'.repeat(43)}`]) await expect(confirmLogin(bad), bad).rejects.toEqual(status(410));
  await expect(acceptInvite(link)).rejects.toEqual(status(410));
  await admin.query("update login_links set expires_at = now() where user_id = $1", [owner.userId]);
  await expect(confirmLogin(link)).rejects.toEqual(status(410));
});

test('pedir acesso não revela contas e tem limite por hora', async () => {
  const { member } = await newOrg();
  await requestLogin('ninguem@example.com');
  expect(await outbox('ninguem@example.com')).toEqual([]);
  const email = await emailOf(member.userId);
  for (let i = 0; i < 8; i++) await requestLogin(email);
  expect(await outbox(email)).toHaveLength(5);
});

test('a aplicação não lê sessões nem links de acesso', async () => {
  for (const t of ['sessions', 'login_links']) await expect(pool.query(`select * from ${t}`)).rejects.toThrow(/permission denied/);
});

test('convite cria a conta, entra na equipe e vale uma vez', async () => {
  const a = await newOrg(), b = await newOrg();
  const email = `nova.${a.orgId}@example.com`;
  await as(a.owner, invite, { name: 'Nova', email: email.toUpperCase(), role: 'member' });
  const old = linkIn((await outbox(email))[0]!);
  await as(a.owner, invite, { name: 'Nova', email, role: 'member' });
  const link = linkIn((await outbox(email))[0]!);
  expect(await inviteInfo(old)).toBeNull(); // o novo substitui o anterior
  expect(await inviteInfo(link)).toEqual({ org: 'Org', name: 'Nova', email });
  const token = await acceptInvite(link);
  const session = (await readSession(token))!;
  expect((await as(session, listFolder, null)).items).toEqual([]);
  await expect(acceptInvite(link)).rejects.toEqual(status(410));
  await expect(as(a.owner, invite, { name: 'Nova', email, role: 'member' })).rejects.toEqual(status(409));

  // A mesma pessoa em dois escritórios troca entre eles, e só entre eles.
  await as(b.owner, invite, { name: 'Outro nome', email, role: 'admin' });
  const second = await acceptInvite(linkIn((await outbox(email))[0]!));
  expect((await readSession(second))!.orgId).toBe(b.orgId);
  expect(await sessionOrgs(second)).toHaveLength(2);
  await switchOrg(second, a.orgId);
  expect(await readSession(second)).toEqual(session);
  await expect(switchOrg(second, (await newOrg()).orgId)).rejects.toEqual(status(400));
});

test('convite cancelado não vale', async () => {
  const { owner, orgId } = await newOrg();
  const email = `c.${orgId}@example.com`;
  await as(owner, invite, { name: 'C', email, role: 'member' });
  const link = linkIn((await outbox(email))[0]!);
  await as(owner, cancelInvite, (await as(owner, listTeam)).invites[0].id);
  await expect(acceptInvite(link)).rejects.toEqual(status(410));
});

test('papéis: só dono mexe em dono e sempre resta um', async () => {
  const { owner, member, join } = await newOrg();
  const manager = await join('admin');
  await expect(as(member, listTeam)).rejects.toEqual(status(403));
  await expect(as(member, setRole, member.userId, 'admin')).rejects.toEqual(status(403));
  await expect(as(manager, setRole, manager.userId, 'owner')).rejects.toEqual(status(403));
  await expect(as(manager, removeMember, owner.userId)).rejects.toEqual(status(403));
  await expect(as(manager, invite, { name: 'X', email: 'x@example.com', role: 'owner' })).rejects.toEqual(status(403));
  await expect(as(owner, setRole, owner.userId, 'member')).rejects.toEqual(status(409));
  await expect(as(owner, setRole, (await newOrg()).member.userId, 'admin')).rejects.toEqual(status(404));
  await as(owner, setRole, manager.userId, 'owner');
  const r = await Promise.allSettled([as(owner, setRole, owner.userId, 'member'), as(manager, setRole, manager.userId, 'member')]);
  expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
});

test('remover da equipe derruba a sessão e preserva o histórico', async () => {
  const { owner, join } = await newOrg();
  const leaver = await join('admin');
  const email = await emailOf(leaver.userId);
  const f = await upload(leaver, null, 'a.txt', Buffer.from('a'));
  await requestLogin(email);
  const token = await confirmLogin(linkIn((await outbox(email))[0]!));
  await as(owner, removeMember, leaver.userId);
  expect(await readSession(token)).toBeNull();
  await expect(withTenant(leaver, async () => {})).rejects.toEqual(status(401));
  expect((await as(owner, details, f.nodeId)).events!.at(-1)).toMatchObject({ type: 'version.created', actor: 'Pessoa removida' });
});

test('download só depois do antivírus; não verificado pede confirmação', async () => {
  const { owner } = await newOrg();
  const f = await upload(owner, null, 'a.txt', Buffer.from('a'));
  await expect(as(owner, downloadUrl, f.nodeId)).rejects.toEqual(status(409));
  await inspectNextVersion(workerPool, () => { throw new Error('antivírus fora do ar'); });
  await expect(as(owner, downloadUrl, f.nodeId, undefined, true)).rejects.toEqual(status(409));
  await admin.query('update versions set inspect_after = now() where node_id = $1', [f.nodeId]);
  await inspectAll(() => ({ write: async () => {}, end: async () => ({ status: 'unscanned', detail: 'x' }) }));
  await expect(as(owner, downloadUrl, f.nodeId)).rejects.toEqual(status(409));
  expect(await as(owner, downloadUrl, f.nodeId, undefined, true)).toContain('http');
});

const env = { ...process.env };
afterEach(() => { process.env = { ...env }; });

/** clamd mínimo: decodifica o protocolo INSTREAM de verdade. */
async function clamd(answer: (body: Buffer) => string) {
  const server = createServer((s) => {
    let buf = Buffer.alloc(0);
    s.on('error', () => {});
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d as Buffer]);
      const parts: Buffer[] = [];
      for (let i = 10; i + 4 <= buf.length;) {
        const n = buf.readUInt32BE(i);
        if (n === 0) return void s.end(answer(Buffer.concat(parts)));
        parts.push(buf.subarray(i + 4, i + 4 + n));
        i += 4 + n;
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  Object.assign(process.env, { ANTIVIRUS: 'clamav', CLAMAV_HOST: '127.0.0.1', CLAMAV_PORT: String((server.address() as AddressInfo).port) });
  return server;
}

test('protocolo do clamd: conteúdo íntegro, respostas e falhas', async () => {
  let got: Buffer = Buffer.alloc(0);
  const server = await clamd((b) => { got = b; return 'stream: OK\0'; });
  const s = openScanner(10);
  await s.write(Buffer.from('abc')); await s.write(Buffer.alloc(0)); await s.write(Buffer.from('def'));
  expect(await s.end()).toEqual({ status: 'clean', detail: null });
  expect(got.toString()).toBe('abcdef');
  server.close();

  expect(parseReply('stream: Win.Test FOUND\0')).toEqual({ status: 'infected', detail: 'Win.Test' });
  expect(parseReply('stream: Heuristics.Limits.Exceeded.MaxFiles FOUND')).toMatchObject({ status: 'unscanned' });
  expect(() => parseReply('')).toThrow();
  expect(() => parseReply('INSTREAM size limit exceeded. ERROR')).toThrow();

  process.env.CLAMAV_PORT = '1';
  const down = openScanner(1);
  await expect((async () => { await down.write(Buffer.from('a')); await down.end(); })()).rejects.toThrow();
  expect(await openScanner(SCAN_MAX_SIZE + 1).end()).toMatchObject({ status: 'unscanned' });
  delete process.env.ANTIVIRUS;
  expect(() => openScanner(1)).toThrow(/ANTIVIRUS/);
});
