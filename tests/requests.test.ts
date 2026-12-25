import { expect, test } from 'vitest';
import { withPortal, withTenant, type PortalTx, type Session } from '../lib/db.ts';
import { openNextRoutine, queueReminders, sendNextEmail } from '../lib/jobs.ts';
import { PermanentMailError, type Mail } from '../lib/mail.ts';
import { createFolder, details, listFolder, setGrant, trash } from '../lib/nodes.ts';
import { beginPortalUpload, completePortalUpload, declareNone, portalView } from '../lib/portal.ts';
import { cancelRequest, clientDetails, createClient, createRequest, createRoutine, listClients, listRequests, requestDetails, reviewItem, rotateLink, setRoutineActive } from '../lib/requests.ts';
import { cleanTaxId } from '../lib/taxid.ts';
import { downloadUrl } from '../lib/uploads.ts';
import { admin, as, inspectAll, newOrg, putParts, workerPool } from './helpers.ts';

const status = (s: number) => expect.objectContaining({ status: s });
const contact = { taxId: '', contactName: 'Carlos', contactEmail: 'carlos@example.com' };
const day = (n: number) => new Date(Date.now() - 3 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);

async function scenario(items = ['Extratos', 'Notas']) {
  const org = await newOrg();
  const clientId = await as(org.owner, createClient, 'Padaria', contact);
  const id = await as(org.owner, createRequest, clientId, { title: 'Fechamento', period: '2026-11', due: day(5), items });
  const d = await as(org.owner, requestDetails, id);
  return { ...org, clientId, id, items: d.items as { id: string }[], token: tokenOf(d.link!), folderId: d.folderId };
}
const tokenOf = (link: string) => link.split('/p/')[1]!;
const portal = <A extends unknown[], R>(token: string, fn: (tx: PortalTx, ...a: A) => Promise<R>, ...args: A) => withPortal(token, (tx) => fn(tx, ...args));
async function send(token: string, itemId: string, name: string, text: string) {
  const body = Buffer.from(text);
  const plan = await portal(token, beginPortalUpload, itemId, { name, size: body.length, mime: 'text/plain', lastModified: 1 });
  await putParts(plan, body);
  await portal(token, completePortalUpload, plan.id);
  return plan.id;
}
/** Processa a fila inteira e devolve só os emails desta solicitação. */
async function drain(requestId: string) {
  const ids = new Set((await admin.query("select id from emails where request_id = $1", [requestId])).rows.map((r) => r.id));
  const sent: Mail[] = [];
  while (await sendNextEmail(workerPool, async (m) => { if (ids.has(m.id)) sent.push(m); }));
  return sent;
}

test('ciclo completo: enviar, devolver, corrigir, aceitar e concluir', async () => {
  const s = await scenario(['Extratos', 'Folha']);
  const [a, b] = s.items as [{ id: string }, { id: string }];
  await send(s.token, a.id, 'extrato.txt', 'um');
  await portal(s.token, declareNone, b.id);
  expect(await as(s.owner, listRequests)).toMatchObject([{ total: 2, accepted: 0, review: 2, late: false }]);

  await expect(as(s.owner, reviewItem, a.id, 'rejected', '')).rejects.toEqual(status(400));
  await as(s.owner, reviewItem, a.id, 'rejected', 'Falta a página 2');
  expect((await portal(s.token, portalView)).items[0]).toMatchObject({ status: 'rejected', note: 'Falta a página 2', files: ['extrato.txt'] });
  await send(s.token, a.id, 'extrato.txt', 'dois');
  await expect(as(s.owner, reviewItem, a.id, 'accepted', '')).rejects.toEqual(status(409)); // antivírus pendente
  await inspectAll();
  await as(s.owner, reviewItem, a.id, 'accepted', '');
  await as(s.owner, reviewItem, b.id, 'accepted', '');

  const d = await as(s.owner, requestDetails, s.id);
  expect(d.status).toBe('done');
  // O reenvio não sobrescreve o arquivo anterior.
  expect(d.items[0].files.map((f: { name: string }) => f.name)).toEqual(['extrato.txt', 'extrato (2).txt']);
  expect((await as(s.owner, details, d.items[0].files[0].id)).versions[0].author).toBe('Padaria');
  await expect(send(s.token, a.id, 'x.txt', 'x')).rejects.toEqual(status(409));
  await as(s.owner, reviewItem, a.id, 'rejected', 'Reabrir');
  expect((await as(s.owner, requestDetails, s.id)).status).toBe('open');
});

test('o portal só enxerga a própria solicitação, mesmo com SQL livre', async () => {
  const s = await scenario();
  const other = await as(s.owner, createRequest, s.clientId, { title: 'Folha', period: '2026-11', due: day(5), items: ['Ponto'] });
  await as(s.owner, createFolder, null, 'Interno');
  await send(s.token, s.items[0]!.id, 'a.txt', 'a');
  const otherItem = (await as(s.owner, requestDetails, other)).items[0].id;

  const read = (sql: string) => withPortal(s.token, async (tx) => (await tx.q(sql)).rows);
  expect(await read('select id from requests')).toEqual([{ id: s.id }]);
  expect(await read('select name from nodes')).toEqual([{ name: 'a.txt' }]);
  expect(await read('select id from request_items')).toHaveLength(2);
  expect(await read('select id from uploads')).toHaveLength(1);
  for (const t of ['users', 'memberships', 'grants', 'emails', 'routines', 'events']) await expect(read(`select * from ${t}`), t).rejects.toThrow(/permission denied/);
  await expect(read('select contact_email from clients')).rejects.toThrow(/permission denied/);
  await expect(withPortal(s.token, (tx) => tx.q("insert into nodes (org_id, kind, name) values ($1, 'file', 'x')", [s.orgId]))).rejects.toThrow(/row-level security/);

  await expect(portal(s.token, declareNone, otherItem)).rejects.toEqual(status(404));
  await expect(send(s.token, otherItem, 'x.txt', 'x')).rejects.toEqual(status(404));
  // A aplicação da equipe não herda as políticas do portal.
  expect((await withTenant((await newOrg()).owner, (tx) => tx.q('select * from requests'))).rows).toEqual([]);
});

test('link adulterado, trocado, cancelado ou de pasta na lixeira não abre', async () => {
  const s = await scenario(), t = await scenario();
  const [id] = s.token.split('.'), [, sig] = t.token.split('.');
  for (const bad of ['', 'x', `${id}.`, `${id}.${sig}`, `${s.token}.x`, `${id}.${'A'.repeat(43)}`]) await expect(portal(bad, portalView), bad).rejects.toEqual(status(404));
  await as(s.owner, rotateLink, s.id);
  await expect(portal(s.token, portalView)).rejects.toEqual(status(404));
  const fresh = tokenOf((await as(s.owner, requestDetails, s.id)).link!);
  expect((await portal(fresh, portalView)).client).toBe('Padaria');
  await as(s.owner, cancelRequest, s.id);
  await expect(portal(fresh, portalView)).rejects.toEqual(status(404));

  const root = (await as(t.owner, listFolder, null)).items[0].id;
  await as(t.owner, trash, root);
  await expect(portal(t.token, portalView)).rejects.toEqual(status(404));
  expect(await as(t.owner, listRequests)).toEqual([]);
  expect(await drain(t.id)).toEqual([]);
});

test('membro só acessa clientes cuja pasta foi compartilhada', async () => {
  const s = await scenario();
  const folder = (await as(s.owner, clientDetails, s.clientId)).folderId;
  const see = async (who: Session) => [(await as(who, listClients)).clients.length, (await as(who, listRequests)).length];
  expect(await see(s.member)).toEqual([0, 0]);
  await expect(as(s.member, requestDetails, s.id)).rejects.toEqual(status(404));
  await as(s.owner, setGrant, folder, s.member.userId, 1);
  expect(await see(s.member)).toEqual([1, 1]);
  expect((await as(s.member, requestDetails, s.id)).link).toBeNull();
  await expect(as(s.member, reviewItem, s.items[0]!.id, 'accepted', '')).rejects.toEqual(status(403));
  await as(s.owner, setGrant, folder, s.member.userId, 2);
  await as(s.member, reviewItem, s.items[0]!.id, 'accepted', '');
  await expect(as(s.member, createClient, 'Outro', contact)).rejects.toEqual(status(403));
  await expect(as((await newOrg()).owner, requestDetails, s.id)).rejects.toEqual(status(404));
});

test('convite e devoluções: um email, com escape e só o que falta', async () => {
  const s = await scenario(['Extratos <b>', 'Notas', 'Ponto']);
  const [first] = await drain(s.id);
  expect(first).toMatchObject({ to: 'carlos@example.com', subject: 'Documentos para Fechamento de novembro de 2026 (Padaria)' });
  expect(first!.html).not.toContain('<b>');
  expect(first!.text).toContain(s.token);

  await as(s.owner, reviewItem, s.items[0]!.id, 'rejected', 'Ilegível');
  await as(s.owner, reviewItem, s.items[1]!.id, 'rejected', 'Mês errado');
  expect(await drain(s.id)).toEqual([]);
  await admin.query("update emails set next_attempt_at = now() where request_id = $1 and status = 'queued'", [s.id]);
  const mails = await drain(s.id);
  expect(mails).toHaveLength(1);
  expect(mails[0]!.text).toMatch(/Ilegível[\s\S]*Mês errado/);
  expect(mails[0]!.text).not.toContain('Ponto');
});

test('falha de email tenta de novo; erro definitivo fica visível', async () => {
  const s = await scenario();
  const row = async () => (await admin.query("select status, attempts, next_attempt_at > now() as later from emails where request_id = $1", [s.id])).rows[0];
  const only = (e: Error) => async (m: Mail) => { if (m.text.includes(s.token)) throw e; };
  while (await sendNextEmail(workerPool, only(new Error('fora do ar'))));
  expect(await row()).toEqual({ status: 'queued', attempts: 1, later: true });
  await admin.query('update emails set next_attempt_at = now() where request_id = $1', [s.id]);
  while (await sendNextEmail(workerPool, only(new PermanentMailError('endereço inválido'))));
  expect(await row()).toMatchObject({ status: 'failed' });
});

test('lembretes: uma vez por etapa, dia útil, horário comercial e só com pendência', async () => {
  const s = await scenario(['Extratos']);
  await admin.query("update requests set due = '2026-12-10', created_at = '2026-12-01T12:00Z' where id = $1", [s.id]);
  const kinds = async () => (await admin.query("select kind from emails where request_id = $1 and kind <> 'invite' order by created_at", [s.id])).rows.map((r) => r.kind);
  const at = (d: string) => queueReminders(workerPool, new Date(d));
  await at('2026-12-04T15:00Z'); expect(await kinds()).toEqual([]);             // faltam 6 dias
  await at('2026-12-07T10:00Z'); expect(await kinds()).toEqual([]);             // 7h em Brasília
  await at('2026-12-07T15:00Z'); await at('2026-12-08T15:00Z');
  expect(await kinds()).toEqual(['before']);
  await at('2026-12-10T15:00Z'); await at('2026-12-11T15:00Z');
  expect(await kinds()).toEqual(['before', 'due']);
  await at('2026-12-12T15:00Z'); expect(await kinds()).toHaveLength(2);         // sábado
  await at('2026-12-14T15:00Z'); expect(await kinds()).toEqual(['before', 'due', 'late2']);
  await portal(s.token, declareNone, s.items[0]!.id);
  await at('2026-12-18T15:00Z'); expect(await kinds()).toHaveLength(3);         // nada pendente
});

test('rotina abre a competência anterior uma única vez', async () => {
  const { owner } = await newOrg();
  const clientId = await as(owner, createClient, 'Oficina', contact);
  await as(owner, createRoutine, clientId, { title: 'Fechamento mensal', dueDay: 5, items: ['Extratos', ' Extratos ', '', 'Notas'] });
  await admin.query("update routines set last_period = '2026-10-01' where client_id = $1", [clientId]);
  const list = async () => (await as(owner, clientDetails, clientId)).requests.map((r) => [r.period, r.due, r.total]);
  const run = async (d: string) => { while (await openNextRoutine(workerPool, new Date(d))); };
  await run('2026-12-01T02:00Z'); expect(await list()).toEqual([]);             // ainda 30/11 em Brasília
  await run('2026-12-01T04:00Z'); await run('2026-12-02T04:00Z');
  expect(await list()).toEqual([['2026-11-01', '2026-12-05', 2]]);
  await run('2027-01-01T04:00Z');
  expect((await list())[0]).toEqual(['2026-12-01', '2027-01-05', 2]);

  const routine = (await as(owner, clientDetails, clientId)).routines[0];
  await as(owner, setRoutineActive, routine.id, false);
  await run('2027-02-01T04:00Z');
  expect(await list()).toHaveLength(2);
});

test('CNPJ, CNPJ alfanumérico e CPF', async () => {
  expect(cleanTaxId('11.222.333/0001-81')).toBe('11222333000181');
  expect(cleanTaxId('12.abc.345/01de-35')).toBe('12ABC34501DE35');
  expect(cleanTaxId('529.982.247-25')).toBe('52998224725');
  expect(cleanTaxId(' ')).toBeNull();
  for (const bad of ['11.222.333/0001-82', '12ABC34501DE36', '52998224724', '00000000000000', '11111111111', '123']) expect(() => cleanTaxId(bad), bad).toThrow();
  const { owner } = await newOrg();
  await as(owner, createClient, 'A', { ...contact, taxId: '11222333000181' });
  await expect(as(owner, createClient, 'B', { ...contact, taxId: '11.222.333/0001-81' })).rejects.toEqual(status(409));
});

test('arquivo infectado do portal é bloqueado e devolvido ao cliente', async () => {
  const s = await scenario(['Extratos']);
  await drain(s.id);
  await send(s.token, s.items[0]!.id, 'extrato.exe', 'MALWARE');
  await inspectAll();
  const d = await as(s.owner, requestDetails, s.id);
  expect(d.items[0]).toMatchObject({ status: 'rejected', note: expect.stringContaining('extrato.exe'), files: [{ scan: 'infected' }] });
  await expect(as(s.owner, downloadUrl, d.items[0].files[0].id, undefined, true)).rejects.toEqual(status(403));
  await admin.query("update emails set next_attempt_at = now() where request_id = $1", [s.id]);
  expect((await drain(s.id)).map((m) => m.text)).toEqual([expect.stringContaining('antivírus bloqueou')]);
  await send(s.token, s.items[0]!.id, 'extrato.pdf', 'ok');
  await inspectAll();
  await as(s.owner, reviewItem, s.items[0]!.id, 'accepted', '');
  expect((await as(s.owner, requestDetails, s.id)).status).toBe('done');
});
