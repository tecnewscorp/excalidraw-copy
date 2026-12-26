import { expect, test } from 'vitest';
import { hasPublicLink, moveAll } from '../lib/move.ts';
import { createFolder, details, listFolder, setGrant, trash } from '../lib/nodes.ts';
import { createShare, listShares, revokeShare, viewShare } from '../lib/shares.ts';
import { admin, as, newOrg, upload } from './helpers.ts';

const status = (s: number) => expect.objectContaining({ status: s });
const names = async (s: Parameters<typeof as>[0], id: string | null) => (await as(s, listFolder, id)).items.map((i) => i.name);

test('move vários juntos, devolve a origem e desfaz', async () => {
  const { owner } = await newOrg();
  const a = await as(owner, createFolder, null, 'A'), b = await as(owner, createFolder, null, 'B');
  const x = await upload(owner, a, 'x.txt', Buffer.from('x'));
  const y = await as(owner, createFolder, a, 'Y');
  await admin.query("update nodes set updated_at = '2020-01-01' where id = $1", [x.nodeId]);
  expect(await as(owner, moveAll, [x.nodeId, y, x.nodeId], b)).toEqual({ from: a, exposed: false });
  expect(await names(owner, b)).toEqual(['Y', 'x.txt']);
  expect((await as(owner, listFolder, b)).items[1].updatedAt.getUTCFullYear()).toBe(2020);
  await as(owner, moveAll, [x.nodeId, y], a);
  expect(await names(owner, b)).toEqual([]);
  expect((await as(owner, details, x.nodeId)).events!.filter((e) => e.type === 'node.moved')).toHaveLength(2);
  await as(owner, moveAll, [x.nodeId], a); // já está lá: não faz nada
  expect((await as(owner, details, x.nodeId)).events!.filter((e) => e.type === 'node.moved')).toHaveLength(2);
});

test('um item que não pode ir impede todos', async () => {
  const { owner } = await newOrg();
  const b = await as(owner, createFolder, null, 'B');
  const livre = await upload(owner, null, 'livre.txt', Buffer.from('1')), igual = await upload(owner, null, 'igual.txt', Buffer.from('2'));
  await upload(owner, b, 'IGUAL.txt', Buffer.from('3'));
  await expect(as(owner, moveAll, [livre.nodeId, igual.nodeId], b)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('"igual.txt"') });
  await expect(as(owner, moveAll, [livre.nodeId, b], b)).rejects.toEqual(status(400));
  expect(await names(owner, null)).toEqual(['B', 'igual.txt', 'livre.txt']);
});

test('exige gestão na origem e edição no destino, dentro da organização', async () => {
  const { owner, member } = await newOrg(), other = await newOrg();
  const a = await as(owner, createFolder, null, 'A'), b = await as(owner, createFolder, null, 'B');
  const f = await upload(owner, a, 'f.txt', Buffer.from('f'));
  const go = (to: string | null) => as(member, moveAll, [f.nodeId], to);
  await as(owner, setGrant, a, member.userId, 2); await as(owner, setGrant, b, member.userId, 2);
  await expect(go(b)).rejects.toEqual(status(403)); // só edita a origem
  await as(owner, setGrant, a, member.userId, 3); await as(owner, setGrant, b, member.userId, 1);
  await expect(go(b)).rejects.toEqual(status(403)); // só vê o destino
  await as(owner, setGrant, b, member.userId, 0);
  await expect(go(b)).rejects.toEqual(status(404)); // nem sabe que existe
  await expect(go(null)).rejects.toEqual(status(403));
  const foreign = await as(other.owner, createFolder, null, 'X');
  await expect(as(owner, moveAll, [f.nodeId], foreign)).rejects.toEqual(status(404));
  await expect(as(other.owner, moveAll, [f.nodeId], foreign)).rejects.toEqual(status(404));
  await expect(as(owner, moveAll, [b], f.nodeId)).rejects.toEqual(status(400)); // arquivo não é pasta
  await as(owner, setGrant, b, member.userId, 2);
  await go(b);
  // Agora vale o acesso do destino: a pessoa edita, mas não gerencia mais.
  expect((await as(member, details, f.nodeId)).level).toBe(2);
  await as(owner, trash, a);
  await expect(as(owner, moveAll, [f.nodeId], a)).rejects.toEqual(status(404));
});

test('avisa quando o destino tem link público, inclusive em pasta acima', async () => {
  const { owner } = await newOrg();
  const top = await as(owner, createFolder, null, 'Pública'), sub = await as(owner, createFolder, top, 'Sub');
  const f = await upload(owner, null, 'f.txt', Buffer.from('f'));
  const { url } = await as(owner, createShare, top, { days: null, password: '' });
  const token = url.split('/s/')[1]!;
  expect(await as(owner, hasPublicLink, sub)).toBe(true);
  expect(await as(owner, moveAll, [f.nodeId], sub)).toEqual({ from: null, exposed: true });
  expect(await viewShare(token, undefined, sub)).toMatchObject({ items: [{ name: 'f.txt' }] });
  expect((await as(owner, moveAll, [f.nodeId], top)).exposed).toBe(false); // já estava visível
  await as(owner, moveAll, [f.nodeId], null);
  expect(await viewShare(token, undefined, top)).toMatchObject({ items: [{ name: 'Sub' }] });
  await as(owner, revokeShare, (await as(owner, listShares, top)).shares[0]!.id);
  expect(await as(owner, hasPublicLink, sub)).toBe(false);
});
