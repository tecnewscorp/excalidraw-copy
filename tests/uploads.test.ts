import { createHash, randomBytes } from 'node:crypto';
import { expect, test } from 'vitest';
import { expireNextUpload, hashNextVersion } from '../lib/jobs.ts';
import { createFolder, details, listFolder, setGrant } from '../lib/nodes.ts';
import { listParts } from '../lib/storage.ts';
import { abortUpload, beginUpload, completeUpload, downloadUrl, MAX_SIZE, PART_SIZE } from '../lib/uploads.ts';
import { admin, as, newOrg, putParts, spec, upload, workerPool } from './helpers.ts';

const status = (s: number) => expect.objectContaining({ status: s });
const hashAll = async () => { while (await hashNextVersion(workerPool)); };

test('envio em partes, retomada, download e hash conferem', async () => {
  const { owner } = await newOrg();
  const body = randomBytes(PART_SIZE * 2 + 123);
  const s = spec(null, 'Balanço (final) 2026.pdf', body);
  const first = await as(owner, beginUpload, s);
  expect(first.parts.map((p) => p.number)).toEqual([1, 2, 3]);
  await putParts({ ...first, parts: first.parts.slice(0, 1) }, body);
  await expect(as(owner, completeUpload, first.id)).rejects.toEqual(status(409));

  const again = await as(owner, beginUpload, s);
  expect(again.id).toBe(first.id);
  expect(again.parts.map((p) => p.number)).toEqual([2, 3]);
  await putParts(again, body);
  const done = await as(owner, completeUpload, first.id);
  expect(await as(owner, completeUpload, first.id)).toEqual(done);

  const r = await fetch(await as(owner, downloadUrl, done.nodeId));
  expect(Buffer.from(await r.arrayBuffer()).equals(body)).toBe(true);
  expect(r.headers.get('content-disposition')).toBe("attachment; filename*=UTF-8''Balan%C3%A7o%20%28final%29%202026.pdf");

  await hashAll();
  const d = await as(owner, details, done.nodeId);
  expect(d.versions[0].sha256).toBe(createHash('sha256').update(body).digest('hex'));
  expect(d.events!.map((e) => e.type)).toEqual(['version.hashed', 'file.downloaded', 'version.created']);
  await expect(admin.query("update versions set sha256 = repeat('0', 64) where node_id = $1", [done.nodeId])).rejects.toThrow(/já registrado/);
});

test('mesmo nome gera nova versão e a anterior continua acessível', async () => {
  const { owner } = await newOrg();
  const v1 = await upload(owner, null, 'contrato.txt', Buffer.from('um'));
  const v2 = await upload(owner, null, 'CONTRATO.txt', Buffer.from('dois'));
  expect(v2).toEqual({ nodeId: v1.nodeId, version: 2 });
  expect(await (await fetch(await as(owner, downloadUrl, v1.nodeId, 1))).text()).toBe('um');
  expect(await (await fetch(await as(owner, downloadUrl, v1.nodeId))).text()).toBe('dois');
  expect((await as(owner, listFolder, null)).items).toMatchObject([{ version: 2, size: 4 }]);
});

test('arquivo vazio', async () => {
  const { owner } = await newOrg();
  expect(await upload(owner, null, 'vazio.txt', Buffer.alloc(0))).toMatchObject({ version: 1 });
});

test('conteúdo maior que o declarado é recusado', async () => {
  const { owner } = await newOrg();
  const plan = await as(owner, beginUpload, spec(null, 'a.txt', Buffer.from('abc')));
  await putParts(plan, Buffer.from('abcdef'));
  await expect(as(owner, completeUpload, plan.id)).rejects.toEqual(status(409));
  // A parte errada volta a ser pedida, então reenviar resolve.
  const again = await as(owner, beginUpload, spec(null, 'a.txt', Buffer.from('abc')));
  expect(again.parts).toHaveLength(1);
  await putParts(again, Buffer.from('abc'));
  expect(await as(owner, completeUpload, again.id)).toMatchObject({ version: 1 });
});

test('envio respeita permissão, inclusive revogada no meio', async () => {
  const { owner, member } = await newOrg();
  const other = await newOrg();
  const dir = await as(owner, createFolder, null, 'Pasta');
  const body = Buffer.from('oi');
  await expect(as(member, beginUpload, spec(dir, 'a.txt', body))).rejects.toEqual(status(404));
  await expect(as(other.owner, beginUpload, spec(dir, 'a.txt', body))).rejects.toEqual(status(404));
  await as(owner, setGrant, dir, member.userId, 1);
  await expect(as(member, beginUpload, spec(dir, 'a.txt', body))).rejects.toEqual(status(403));
  await as(owner, setGrant, dir, member.userId, 2);
  const plan = await as(member, beginUpload, spec(dir, 'a.txt', body));
  await putParts(plan, body);
  await expect(as(owner, completeUpload, plan.id)).rejects.toEqual(status(404));
  await as(owner, setGrant, dir, member.userId, 0);
  await expect(as(member, completeUpload, plan.id)).rejects.toEqual(status(404));
});

test('download exige acesso', async () => {
  const a = await newOrg(), b = await newOrg();
  const f = await upload(a.owner, null, 'a.txt', Buffer.from('x'));
  await expect(as(a.member, downloadUrl, f.nodeId)).rejects.toEqual(status(404));
  await expect(as(b.owner, downloadUrl, f.nodeId)).rejects.toEqual(status(404));
});

test('versões simultâneas recebem números distintos', async () => {
  const { owner } = await newOrg();
  await upload(owner, null, 'a.txt', Buffer.from('0'));
  const plans = await Promise.all(['11', '222', '3333'].map(async (t) => {
    const p = await as(owner, beginUpload, spec(null, 'a.txt', Buffer.from(t)));
    await putParts(p, Buffer.from(t));
    return p;
  }));
  const done = await Promise.all(plans.map((p) => as(owner, completeUpload, p.id)));
  expect(done.map((d) => d.version).sort()).toEqual([2, 3, 4]);
});

test('cancelar e expirar liberam o storage', async () => {
  const { owner } = await newOrg();
  const body = Buffer.from('abc');
  const locate = async (id: string) => (await admin.query('select * from uploads where id = $1', [id])).rows[0];

  const a = await as(owner, beginUpload, spec(null, 'a.txt', body));
  await putParts(a, body);
  await as(owner, abortUpload, a.id);
  const ra = await locate(a.id);
  expect(await listParts(ra.storage_key, ra.multipart_id) ?? []).toEqual([]);

  const b = await as(owner, beginUpload, spec(null, 'b.txt', body));
  await admin.query("update uploads set expires_at = now() - interval '1 minute' where id = $1", [b.id]);
  while (await expireNextUpload(workerPool));
  const rb = await locate(b.id);
  expect(rb.status).toBe('aborted');
  expect(await listParts(rb.storage_key, rb.multipart_id) ?? []).toEqual([]);
  await expect(as(owner, completeUpload, b.id)).rejects.toEqual(status(404));
});

test('limites de tamanho', async () => {
  const { owner } = await newOrg();
  await expect(as(owner, beginUpload, { ...spec(null, 'g', Buffer.alloc(0)), size: MAX_SIZE + 1 })).rejects.toEqual(status(400));
});
