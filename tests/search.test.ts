import { expect, test } from 'vitest';
import { createFolder, rename, setGrant, trash } from '../lib/nodes.ts';
import { search } from '../lib/search.ts';
import { admin, as, newOrg } from './helpers.ts';

type Found = { name: string; path: string[]; folder: string | null };
const find = async (s: Parameters<typeof as>[0], q: string) => ((await as(s, search, q)).items as Found[]);
const names = async (s: Parameters<typeof as>[0], q: string) => (await find(s, q)).map((i) => i.name);

test('acha sem acento, sem maiúscula e com palavras em qualquer ordem', async () => {
  const { owner } = await newOrg();
  const top = await as(owner, createFolder, null, 'Financeiro');
  await as(owner, createFolder, top, 'Relatório de Ação 2026');
  expect(await names(owner, 'relatorio')).toEqual(['Relatório de Ação 2026']);
  expect(await names(owner, '2026 AÇÃO')).toEqual(['Relatório de Ação 2026']);
  expect(await names(owner, 'relato\u0301rio')).toEqual(['Relatório de Ação 2026']);
  expect(await names(owner, 'relatorio 2027')).toEqual([]);
  expect(await find(owner, 'acao')).toMatchObject([{ path: ['Financeiro'], folder: top }]);
});

test('curinga e barra são texto comum, e uma letra não busca', async () => {
  const { owner } = await newOrg();
  for (const n of ['100% pronto', 'a_b', 'axb']) await as(owner, createFolder, null, n);
  expect(await names(owner, '0%')).toEqual(['100% pronto']);
  expect(await names(owner, 'a_b')).toEqual(['a_b']);
  expect(await names(owner, '%%')).toEqual([]);
  expect(await names(owner, '\\\\')).toEqual([]);
  expect(await names(owner, 'a')).toEqual([]);
  expect(await names(owner, '  ')).toEqual([]);
});

test('começo do nome vem primeiro, e renomear atualiza a busca', async () => {
  const { owner } = await newOrg();
  await as(owner, createFolder, null, 'O contrato');
  const id = await as(owner, createFolder, null, 'Contrato social');
  expect(await names(owner, 'contrato')).toEqual(['Contrato social', 'O contrato']);
  await as(owner, rename, id, 'Estatuto');
  expect(await names(owner, 'contrato')).toEqual(['O contrato']);
  expect(await names(owner, 'estatuto')).toEqual(['Estatuto']);
});

test('membro só acha o que acessa, e o caminho não revela pastas acima', async () => {
  const { owner, member } = await newOrg(), other = await newOrg();
  const top = await as(owner, createFolder, null, 'Projeto secreto');
  const shared = await as(owner, createFolder, top, 'Projeto aberto');
  const inner = await as(owner, createFolder, shared, 'Projeto interno');
  await as(owner, createFolder, top, 'Projeto irmão');
  expect(await names(member, 'projeto')).toEqual([]);
  await as(owner, setGrant, shared, member.userId, 1);
  await as(owner, setGrant, inner, member.userId, 2); // concessão repetida não duplica
  expect(await find(member, 'projeto')).toMatchObject([
    { name: 'Projeto aberto', path: [], folder: null }, { name: 'Projeto interno', path: ['Projeto aberto'], folder: shared }]);
  expect(await names(owner, 'projeto')).toHaveLength(4);
  expect(await names(other.owner, 'projeto')).toEqual([]);
});

test('lixeira some da busca, junto com o que está dentro', async () => {
  const { owner, member } = await newOrg();
  const top = await as(owner, createFolder, null, 'Nota mãe');
  const child = await as(owner, createFolder, top, 'Nota filha');
  await as(owner, setGrant, child, member.userId, 1);
  expect(await names(member, 'nota')).toEqual(['Nota filha']);
  await as(owner, trash, top);
  expect(await names(owner, 'nota')).toEqual([]);
  expect(await names(member, 'nota')).toEqual([]);
});

test('limita a cem resultados e avisa que há mais', async () => {
  const { orgId, owner } = await newOrg();
  await admin.query("insert into nodes (org_id, kind, name, created_by) select $1, 'folder', 'Lote ' || i, $2 from generate_series(1, 101) i", [orgId, owner.userId]);
  const r = await as(owner, search, 'lote');
  expect([r.items.length, r.more]).toEqual([100, true]);
});
