import { expect, test } from 'vitest';
import { pool, withTenant } from '../lib/db.ts';
import { createFolder, details, listFolder, listTrash, move, rename, restore, setGrant, trash } from '../lib/nodes.ts';
import { seal, unseal } from '../lib/session.ts';
import { admin, as, newOrg } from './helpers.ts';

const status = (s: number) => expect.objectContaining({ status: s });

test('uma organização não lê nem altera itens de outra', async () => {
  const a = await newOrg(), b = await newOrg();
  const id = await as(a.owner, createFolder, null, 'Sigiloso');
  await expect(as(b.owner, details, id)).rejects.toEqual(status(404));
  await expect(as(b.owner, rename, id, 'x')).rejects.toEqual(status(404));
  await expect(as(b.owner, createFolder, id, 'x')).rejects.toEqual(status(404));
  expect((await as(b.owner, listFolder, null)).items).toEqual([]);
});

test('RLS isola mesmo uma consulta sem filtro, em todas as tabelas', async () => {
  const a = await newOrg(), b = await newOrg();
  const id = await as(a.owner, createFolder, null, 'A');
  await as(a.owner, setGrant, id, a.member.userId, 1);
  for (const t of ['nodes', 'grants', 'events']) {
    expect((await withTenant(b.owner, (tx) => tx.q(`select * from ${t}`))).rows, t).toEqual([]);
    expect((await pool.query(`select * from ${t}`)).rows, `${t} sem contexto`).toEqual([]);
  }
  const users = await withTenant(b.owner, (tx) => tx.q('select id from users'));
  expect(users.rows.map((r) => r.id).sort()).toEqual([b.owner.userId, b.member.userId].sort());
  expect((await withTenant(b.owner, (tx) => tx.q('select id from organizations'))).rows).toEqual([{ id: b.orgId }]);
  const unprotected = await admin.query("select relname from pg_class where relkind = 'r' and relnamespace = 'public'::regnamespace and not relrowsecurity");
  expect(unprotected.rows.map((r) => r.relname)).toEqual(['schema_migrations']);
});

test('RLS recusa gravar em outra organização', async () => {
  const a = await newOrg(), b = await newOrg();
  await expect(withTenant(b.owner, (tx) => tx.q(
    "insert into nodes (org_id, kind, name, created_by) values ($1, 'folder', 'x', $2)", [a.orgId, b.owner.userId],
  ))).rejects.toThrow(/row-level security/);
});

test('a aplicação não altera nem apaga eventos', async () => {
  const a = await newOrg();
  for (const sql of ["update events set type = 'x'", 'delete from events', 'delete from versions', 'update versions set size = 1']) {
    await expect(withTenant(a.owner, (tx) => tx.q(sql))).rejects.toThrow(/permission denied/);
  }
});

test('membro só vê o que foi compartilhado, com herança', async () => {
  const { owner, member } = await newOrg();
  const top = await as(owner, createFolder, null, 'Clientes');
  const sub = await as(owner, createFolder, top, 'Padaria');
  const deep = await as(owner, createFolder, sub, '2026');
  const other = await as(owner, createFolder, top, 'Oficina');
  expect((await as(member, listFolder, null)).items).toEqual([]);

  await as(owner, setGrant, sub, member.userId, 1);
  expect((await as(member, listFolder, null)).items.map((i) => i.name)).toEqual(['Padaria']);
  // O caminho não revela a pasta superior.
  expect((await as(member, listFolder, deep)).path.map((p) => p.name)).toEqual(['Padaria', '2026']);
  await expect(as(member, details, other)).rejects.toEqual(status(404));
  await expect(as(member, details, top)).rejects.toEqual(status(404));
  await expect(as(member, rename, deep, 'x')).rejects.toEqual(status(403));
  expect((await as(member, details, deep)).people).toBeNull();

  await as(owner, setGrant, sub, member.userId, 2);
  await as(member, rename, deep, 'Ano 2026');
  await expect(as(member, createFolder, null, 'raiz')).rejects.toEqual(status(403));
  await expect(as(member, setGrant, sub, member.userId, 3)).rejects.toEqual(status(403));
  await expect(as(member, move, deep, null)).rejects.toEqual(status(403));

  await as(owner, setGrant, sub, member.userId, 0);
  await expect(as(member, details, deep)).rejects.toEqual(status(404));
});

test('concessão só para membros da própria organização', async () => {
  const a = await newOrg(), b = await newOrg();
  const id = await as(a.owner, createFolder, null, 'A');
  await expect(as(a.owner, setGrant, id, b.member.userId, 1)).rejects.toEqual(status(404));
});

test('quem sai da organização perde acesso na hora', async () => {
  const { member, orgId } = await newOrg();
  await admin.query('delete from memberships where org_id = $1 and user_id = $2', [orgId, member.userId]);
  await expect(as(member, listFolder, null)).rejects.toEqual(status(401));
});

test('mover não cria ciclos, nem com pedidos simultâneos', async () => {
  const { owner } = await newOrg();
  const a = await as(owner, createFolder, null, 'A');
  const b = await as(owner, createFolder, null, 'B');
  await expect(as(owner, move, a, a)).rejects.toEqual(status(400));
  const r = await Promise.allSettled([as(owner, move, a, b), as(owner, move, b, a)]);
  expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
});

test('lixeira esconde descendentes e restaura com segurança', async () => {
  const { owner } = await newOrg();
  const a = await as(owner, createFolder, null, 'A');
  const b = await as(owner, createFolder, a, 'B');
  await as(owner, trash, b);
  await as(owner, trash, a);
  await expect(as(owner, details, b)).rejects.toEqual(status(404));
  expect(await as(owner, listTrash)).toHaveLength(2);
  await expect(as(owner, restore, b)).rejects.toEqual(status(409));
  const twin = await as(owner, createFolder, null, 'a');
  await expect(as(owner, restore, a)).rejects.toEqual(status(409));
  await as(owner, rename, twin, 'outra');
  await as(owner, restore, a);
  await as(owner, restore, b);
  expect((await as(owner, listFolder, a)).items.map((i) => i.name)).toEqual(['B']);
});

test('nomes repetidos ou inválidos são recusados', async () => {
  const { owner } = await newOrg();
  await as(owner, createFolder, null, 'Notas');
  await expect(as(owner, createFolder, null, 'NOTAS')).rejects.toEqual(status(409));
  for (const n of ['', '  ', '..', 'a/b', 'a\\b', 'a\nb', 'x'.repeat(256)]) {
    await expect(as(owner, createFolder, null, n), n).rejects.toEqual(status(400));
  }
});

test('sessão adulterada ou vencida não vale', () => {
  const s = { userId: 'u', orgId: 'o' };
  const t = seal(s);
  expect(unseal(t)).toEqual(s);
  const forged = Buffer.from(JSON.stringify({ userId: 'u', orgId: 'outra', exp: 9e15 })).toString('base64url');
  expect(unseal(`${forged}.${t.split('.')[1]}`)).toBeNull();
  expect(unseal(seal(s, Date.now() - 13 * 3600_000))).toBeNull();
  expect(unseal('lixo')).toBeNull();
});
