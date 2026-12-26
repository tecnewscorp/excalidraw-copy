import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { withTenant } from '../lib/db.ts';
import { createFolder, details, move, setGrant, trash, restore } from '../lib/nodes.ts';
import { createShare, listShares, revokeShare, shareDownload, unlockShare, viewShare } from '../lib/shares.ts';
import { signedUrl } from '../lib/signed-link.ts';
import { admin, as, inspectAll, newOrg, upload } from './helpers.ts';

const status = (s: number) => expect.objectContaining({ status: s });
const open = { days: 7, password: '' };
const tokenOf = (url: string) => url.split('/s/')[1]!;
const names = async (token: string, folder: string | null = null) => {
  const v = await viewShare(token, undefined, folder);
  if (v.locked) throw new Error('bloqueado');
  return { items: v.items.map((i: { name: string }) => i.name), path: v.path.map((p: { name: string }) => p.name) };
};

async function scene() {
  const org = await newOrg();
  const top = await as(org.owner, createFolder, null, 'Interno');
  const shared = await as(org.owner, createFolder, top, 'Para fora');
  const sub = await as(org.owner, createFolder, shared, 'Fotos');
  await upload(org.owner, top, 'segredo.txt', Buffer.from('segredo'));
  await upload(org.owner, sub, 'foto.txt', Buffer.from('versao um'));
  await inspectAll();
  const idOf = async (name: string) => (await admin.query('select id from nodes where org_id = $1 and name = $2', [org.orgId, name])).rows[0].id as string;
  return { ...org, top, shared, sub, secretId: await idOf('segredo.txt'), fileId: await idOf('foto.txt') };
}

test('o link mostra só o que está dentro do item compartilhado', async () => {
  const s = await scene();
  const token = tokenOf((await as(s.owner, createShare, s.shared, open)).url);
  expect(await names(token)).toEqual({ items: ['Fotos'], path: ['Para fora'] });
  expect(await names(token, s.sub)).toEqual({ items: ['foto.txt'], path: ['Para fora', 'Fotos'] });
  await expect(viewShare(token, undefined, s.top)).rejects.toEqual(status(404));
  await expect(viewShare(token, undefined, s.secretId)).rejects.toEqual(status(404));
  await expect(shareDownload(token, undefined, s.secretId, true)).rejects.toEqual(status(404));
  const other = await scene();
  await expect(shareDownload(token, undefined, other.fileId, true)).rejects.toEqual(status(404));
  // Um arquivo movido para fora deixa de estar no link.
  await as(s.owner, move, s.fileId, s.top);
  await expect(shareDownload(token, undefined, s.fileId, true)).rejects.toEqual(status(404));
});

test('baixa a versão atual, conta e registra no histórico', async () => {
  const s = await scene();
  await upload(s.owner, s.sub, 'foto.txt', Buffer.from('versao dois'));
  const token = tokenOf((await as(s.owner, createShare, s.fileId, open)).url);
  await expect(shareDownload(token, undefined, s.fileId, false)).rejects.toEqual(status(409)); // antivírus pendente
  await inspectAll();
  expect(await (await fetch(await shareDownload(token, undefined, s.fileId, false))).text()).toBe('versao dois');
  expect((await as(s.owner, listShares, s.fileId)).shares).toMatchObject([{ downloads: 1, password: false }]);
  expect((await as(s.owner, details, s.fileId)).events![0]).toMatchObject({ type: 'share.downloaded', data: { version: 2 }, actor: null });
  await upload(s.owner, s.sub, 'foto.txt', Buffer.from('MALWARE'));
  await inspectAll();
  await expect(shareDownload(token, undefined, s.fileId, true)).rejects.toEqual(status(403));
});

test('vencer, desativar ou ir para a lixeira corta o acesso', async () => {
  const s = await scene();
  const token = tokenOf((await as(s.owner, createShare, s.shared, open)).url);
  await as(s.owner, trash, s.top);
  await expect(names(token)).rejects.toEqual(status(404));
  await as(s.owner, restore, s.top);
  await as(s.owner, trash, s.sub);
  expect((await names(token)).items).toEqual([]);
  await expect(shareDownload(token, undefined, s.fileId, true)).rejects.toEqual(status(404));
  await as(s.owner, restore, s.sub);
  const [link] = (await as(s.owner, listShares, s.shared)).shares;
  await as(s.owner, revokeShare, link!.id);
  await expect(names(token)).rejects.toEqual(status(404));
  const second = tokenOf((await as(s.owner, createShare, s.shared, open)).url);
  await admin.query("update share_links set expires_at = now() - interval '1 second' where revoked_at is null and org_id = $1", [s.orgId]);
  await expect(names(second)).rejects.toEqual(status(404));
});

test('link com senha não revela nada, e trava depois de vinte erros', async () => {
  const s = await scene();
  const token = tokenOf((await as(s.owner, createShare, s.shared, { days: null, password: 'girassol' })).url);
  const other = tokenOf((await as(s.owner, createShare, s.shared, { days: null, password: 'girassol' })).url);
  expect(await viewShare(token, undefined, null)).toEqual({ locked: true });
  await expect(shareDownload(token, undefined, s.fileId, true)).rejects.toEqual(status(403));
  const cookie = await unlockShare(token, 'girassol');
  const pass = cookie.split(';')[0]!.split('=')[1]!;
  expect(await viewShare(token, pass, null)).toMatchObject({ locked: false });
  // O passe não serve para outro link nem com validade adulterada.
  expect(await viewShare(other, pass, null)).toEqual({ locked: true });
  expect(await viewShare(token, `9999999999.${pass.split('.')[1]}`, null)).toEqual({ locked: true });
  for (let i = 0; i < 20; i++) await expect(unlockShare(token, 'errada')).rejects.toEqual(status(403));
  await expect(unlockShare(token, 'girassol')).rejects.toEqual(status(429));
  const stored = await admin.query('select password_hash from share_links where org_id = $1', [s.orgId]);
  expect(JSON.stringify(stored.rows)).not.toContain('girassol');
});

test('só gestores criam, veem e desativam links', async () => {
  const s = await scene(), b = await scene();
  for (const level of [1, 2]) {
    await as(s.owner, setGrant, s.shared, s.member.userId, level);
    await expect(as(s.member, createShare, s.shared, open)).rejects.toEqual(status(403));
    await expect(as(s.member, listShares, s.shared)).rejects.toEqual(status(403));
  }
  await as(s.owner, createShare, s.shared, open);
  const id = (await as(s.owner, listShares, s.shared)).shares[0]!.id;
  await expect(as(s.member, revokeShare, id)).rejects.toEqual(status(403));
  await expect(as(b.owner, revokeShare, id)).rejects.toEqual(status(404));
  await expect(as(b.owner, createShare, s.shared, open)).rejects.toEqual(status(404));
  await as(s.owner, setGrant, s.shared, s.member.userId, 3);
  await as(s.member, revokeShare, id);
});

test('assinatura inventada ou de outra finalidade não abre', async () => {
  const s = await scene();
  await as(s.owner, createShare, s.shared, open);
  const id = (await as(s.owner, listShares, s.shared)).shares[0]!.id;
  for (const purpose of ['portal', 'login', 'invite'] as const) {
    await expect(viewShare(signedUrl(purpose, id).split('/').pop()!, undefined, null)).rejects.toEqual(status(404));
  }
  await expect(viewShare(tokenOf(signedUrl('share', randomUUID())), undefined, null)).rejects.toEqual(status(404));
  await expect(viewShare('x.y', undefined, null)).rejects.toEqual(status(404));
});

test('o papel do visitante não lê nem altera nada além do link', async () => {
  const s = await scene();
  await as(s.owner, createShare, s.sub, open);
  const link = (await as(s.owner, listShares, s.sub)).shares[0]!.id;
  const visitor = (sql: string) => withTenant(s.owner, async (tx) => {
    await tx.q("select set_config('app.share_id', $1, true), set_config('app.share_node', $2, true)", [link, s.sub]);
    await tx.q('set local role acervo_share');
    return (await tx.q(sql)).rows;
  });
  expect((await visitor('select name from nodes order by name')).map((r) => r.name)).toEqual(['Fotos', 'foto.txt']);
  expect(await visitor('select number from versions')).toEqual([{ number: 1 }]);
  for (const sql of ['select * from users', 'select * from events', 'select * from grants', 'select * from clients', 'select password_hash from share_links',
    'select created_by from nodes', "update nodes set name = 'x'", 'update share_links set expires_at = null', 'delete from nodes']) {
    await expect(visitor(sql), sql).rejects.toThrow(/permission denied/);
  }
  await expect(visitor(`insert into events (org_id, node_id, type) values ('${s.orgId}', '${s.secretId}', 'share.downloaded')`)).rejects.toThrow(/row-level security/);
});
