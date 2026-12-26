import { expect, test } from 'vitest';
import { pool, withPortal } from '../lib/db.ts';
import { deleteNextObject } from '../lib/jobs.ts';
import { createFolder, details, listFolder, listTrash, restore, setGrant, trash } from '../lib/nodes.ts';
import { spaceOf } from '../lib/plan.ts';
import { portalView } from '../lib/portal.ts';
import { emptyTrash, nodeSummary, purgeNode, purgeVersions, recentlyPurged, trashSummary } from '../lib/purge.ts';
import { clientDetails, createClient, createRequest } from '../lib/requests.ts';
import { signedUrl } from '../lib/signed-link.ts';
import { objectSize, listParts } from '../lib/storage.ts';
import { beginUpload } from '../lib/uploads.ts';
import { admin, as, newOrg, putParts, spec, upload, workerPool } from './helpers.ts';

const status = (s: number) => expect.objectContaining({ status: s });
const text = (s: string) => Buffer.from(s);
const keys = async (nodeId: string) => (await admin.query('select storage_key from versions where node_id = $1 order by number', [nodeId])).rows.map((r) => r.storage_key as string);
const count = async (sql: string, ...args: unknown[]) => Number((await admin.query(sql, args)).rows[0].count);
const drain = async () => { while (await deleteNextObject(workerPool)); };

test('excluir libera o banco, o espaço e o storage, e deixa registro', async () => {
  const { owner, orgId } = await newOrg();
  await admin.query("update organizations set plan = 'free' where id = $1", [orgId]);
  const folder = await as(owner, createFolder, null, 'Pasta');
  const sub = await as(owner, createFolder, folder, 'Sub');
  const f = await upload(owner, sub, 'a.txt', text('um'));
  await upload(owner, sub, 'a.txt', text('dois'));
  const keep = await upload(owner, null, 'fica.txt', text('fica'));
  const gone = await keys(f.nodeId), kept = await keys(keep.nodeId);
  await expect(as(owner, purgeNode, sub)).rejects.toEqual(status(409)); // fora da lixeira
  await as(owner, trash, sub);
  expect(await as(owner, nodeSummary, sub)).toEqual({ files: 1, folders: 1, size: 6, contacts: 0, requests: 0 });
  await as(owner, purgeNode, sub);
  expect(await as(owner, listTrash)).toEqual([]);
  expect((await as(owner, (tx) => spaceOf(tx.q, orgId)))!.used).toBe(4);
  await drain();
  for (const k of gone) expect(await objectSize(k)).toBeNull();
  expect(await objectSize(kept[0]!)).toBe(4);
  expect((await as(owner, details, folder)).events![0]).toMatchObject({ type: 'node.purged', data: { name: 'Sub', files: 1, size: 6 } });
  expect(await as(owner, recentlyPurged)).toMatchObject([{ name: 'Sub', actor: 'owner' }]);
  await expect(as(owner, restore, sub)).rejects.toEqual(status(404));
});

test('só quem gerencia exclui; esvaziar é de quem administra; nada cruza organizações', async () => {
  const a = await newOrg(), b = await newOrg();
  const folder = await as(a.owner, createFolder, null, 'P');
  const f = await upload(a.owner, folder, 'a.txt', text('a'));
  await upload(a.owner, folder, 'a.txt', text('b'));
  await as(a.owner, setGrant, folder, a.member.userId, 2);
  await expect(as(a.member, purgeVersions, f.nodeId, 1, 1)).rejects.toEqual(status(403));
  await as(a.member, trash, f.nodeId);
  await expect(as(a.member, purgeNode, f.nodeId)).rejects.toEqual(status(403));
  await expect(as(a.member, trashSummary)).rejects.toEqual(status(403));
  await expect(as(a.member, emptyTrash, '2100-01-01 00:00:00+00')).rejects.toEqual(status(403));
  expect(await as(a.member, recentlyPurged)).toEqual([]);
  await expect(as(b.owner, purgeNode, f.nodeId)).rejects.toEqual(status(404));
  await as(b.owner, emptyTrash, '2100-01-01 00:00:00+00');
  // Mesmo chamando a função direto, o banco confere de novo.
  for (const s of [a.member, b.owner]) await expect(as(s, (tx) => tx.q('select purge_nodes($1)', [[f.nodeId]]))).rejects.toThrow(/lixeira ou sem acesso/);
  await expect(as(b.owner, (tx) => tx.q('select * from purge_versions($1, 1, 9)', [f.nodeId]))).rejects.toThrow(/sem acesso/);
  await expect(as(a.owner, (tx) => tx.q('select purge_nodes($1)', [[folder]]))).rejects.toThrow(/lixeira ou sem acesso/);
  for (const sql of ['delete from versions', 'delete from nodes', 'delete from events', 'select * from deletions']) await expect(as(a.owner, (tx) => tx.q(sql)), sql).rejects.toThrow(/permission denied/);
  await expect(pool.query("select purge_nodes('{}')")).resolves.toBeTruthy();
  expect(await keys(f.nodeId)).toHaveLength(2);
  // Com o nível de gestão, a mesma pessoa consegue.
  await as(a.owner, setGrant, folder, a.member.userId, 3);
  await as(a.member, purgeNode, f.nodeId);
  expect(await keys(f.nodeId)).toHaveLength(0);
});

test('versões antigas saem, a atual nunca, e a numeração segue', async () => {
  const { owner } = await newOrg();
  let id = '';
  for (const t of ['1', '22', '333', '4444']) id = (await upload(owner, null, 'a.txt', text(t))).nodeId;
  const [k1, , , k4] = await keys(id);
  await as(owner, purgeVersions, id, 1, 1);
  await expect(as(owner, purgeVersions, id, 4, 4)).rejects.toEqual(status(409));
  // A pessoa viu a 3 como a última antiga; a 4 segue mesmo com intervalo maior.
  await as(owner, purgeVersions, id, 1, 9);
  expect((await as(owner, details, id)).versions.map((v) => v.number)).toEqual([4]);
  await drain();
  expect(await objectSize(k1!)).toBeNull();
  expect(await objectSize(k4!)).toBe(4);
  expect((await upload(owner, null, 'a.txt', text('5'))).version).toBe(5);
  expect((await as(owner, details, id)).events!.filter((e) => e.type === 'version.purged').map((e) => e.data.version).sort()).toEqual([1, 2, 3]);
});

test('esvaziar só apaga o que estava no resumo', async () => {
  const { owner } = await newOrg();
  const folder = await as(owner, createFolder, null, 'P');
  const inside = await upload(owner, folder, 'dentro.txt', text('x'));
  await as(owner, trash, inside.nodeId); // lixeira dentro de pasta que também vai para a lixeira
  await as(owner, trash, folder);
  const s = await as(owner, trashSummary);
  expect(s).toMatchObject({ files: 1, folders: 1, size: 1 });
  const late = await upload(owner, null, 'depois.txt', text('y'));
  await as(owner, trash, late.nodeId);
  await as(owner, emptyTrash, s.before!);
  expect((await as(owner, listTrash)).map((i) => i.name)).toEqual(['depois.txt']);
  expect((await as(owner, recentlyPurged)).map((e) => e.name).sort()).toEqual(['P', 'dentro.txt']);
});

test('pasta de contato leva contato e pedidos, e o link do portal cai', async () => {
  const { owner, orgId } = await newOrg();
  const client = await as(owner, createClient, 'Contato', { taxId: '', contactName: 'C', contactEmail: 'c@example.com' });
  const due = new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10);
  const request = await as(owner, createRequest, client, { title: 'T', period: '2026-12', due, items: ['Doc'] });
  const other = await as(owner, createClient, 'Outro', { taxId: '', contactName: 'O', contactEmail: 'o@example.com' });
  const folder = (await as(owner, clientDetails, client)).folderId;
  await as(owner, trash, folder);
  expect(await as(owner, nodeSummary, folder)).toMatchObject({ folders: 2, contacts: 1, requests: 1 });
  await as(owner, purgeNode, folder);
  await expect(as(owner, clientDetails, client)).rejects.toEqual(status(404));
  await expect(withPortal(signedUrl('portal', request).split('/p/')[1]!, portalView)).rejects.toEqual(status(404));
  expect(await count('select count(*) from emails where org_id = $1', orgId)).toBe(0);
  expect((await as(owner, clientDetails, other)).name).toBe('Outro');
});

test('envio em aberto para a pasta excluída não sobra no storage', async () => {
  const { owner } = await newOrg();
  const folder = await as(owner, createFolder, null, 'P');
  const plan = await as(owner, beginUpload, spec(folder, 'a.txt', text('abc')));
  await putParts(plan, text('abc'));
  const u = (await admin.query('select storage_key, multipart_id from uploads where id = $1', [plan.id])).rows[0];
  await as(owner, trash, folder);
  await as(owner, purgeNode, folder);
  await drain();
  expect(await listParts(u.storage_key, u.multipart_id)).toBeNull();
});

test('falha no storage mantém a exclusão na fila', async () => {
  const { owner } = await newOrg();
  const f = await upload(owner, null, 'a.txt', text('a'));
  const [key] = await keys(f.nodeId);
  await drain();
  await as(owner, trash, f.nodeId); await as(owner, purgeNode, f.nodeId);
  await deleteNextObject(workerPool, async () => { throw new Error('storage fora do ar'); });
  expect(await count('select count(*) from deletions where storage_key = $1 and attempts = 1', key)).toBe(1);
  await admin.query('update deletions set next_attempt_at = now() where storage_key = $1', [key]);
  await drain();
  expect(await objectSize(key!)).toBeNull();
  expect(await count('select count(*) from deletions where storage_key = $1', key)).toBe(0);
});

test('restaurar, excluir e excluir de novo ao mesmo tempo não corrompe', async () => {
  const { owner } = await newOrg();
  for (let i = 0; i < 6; i++) {
    const f = await upload(owner, null, `${i}.txt`, text('a'));
    await as(owner, trash, f.nodeId);
    const r = await Promise.allSettled([as(owner, purgeNode, f.nodeId), as(owner, restore, f.nodeId), as(owner, purgeNode, f.nodeId)]);
    const alive = (await as(owner, listFolder, null)).items.some((n) => n.id === f.nodeId);
    expect((await keys(f.nodeId)).length).toBe(alive ? 1 : 0);
    expect(r[1]!.status).toBe(alive ? 'fulfilled' : 'rejected');
    for (const x of r) if (x.status === 'rejected') expect([404, 409]).toContain(x.reason.status);
  }
});

test('arquivo sendo verificado avisa em vez de travar', async () => {
  const { owner } = await newOrg();
  const f = await upload(owner, null, 'a.txt', text('a'));
  await as(owner, trash, f.nodeId);
  const c = await admin.connect();
  try {
    await c.query('begin'); await c.query('select 1 from versions where node_id = $1 for update', [f.nodeId]);
    await expect(as(owner, purgeNode, f.nodeId)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('verificação') });
  } finally { await c.query('rollback'); c.release(); }
  await as(owner, purgeNode, f.nodeId);
}, 20_000);

test('pasta com milhares de arquivos sai em poucos segundos', async () => {
  const { owner, orgId } = await newOrg();
  const folder = await as(owner, createFolder, null, 'Grande');
  await admin.query(`with n as (insert into nodes (org_id, parent_id, kind, name, created_by) select $1, $2, 'file', i || '.txt', $3 from generate_series(1, 20000) i returning id),
    v as (insert into versions (org_id, node_id, number, storage_key, size, mime, scan, created_by) select $1, id, 1, 'teste/' || id, 1, 'a/b', 'clean', $3 from n returning id, node_id) select count(*) from v`, [orgId, folder, owner.userId]);
  await admin.query('update nodes n set current_version_id = v.id from versions v where v.node_id = n.id and n.org_id = $1', [orgId]);
  await admin.query('analyze nodes, versions'); // o autovacuum faz isto cerca de um minuto depois de uma carga assim
  await as(owner, trash, folder);
  const t = Date.now();
  await as(owner, nodeSummary, folder);
  await as(owner, purgeNode, folder);
  const ms = Date.now() - t;
  console.log(`20 mil arquivos: ${ms} ms`);
  expect(ms).toBeLessThan(8_000);
  await admin.query("delete from deletions where storage_key like 'teste/%'");
}, 30_000);
