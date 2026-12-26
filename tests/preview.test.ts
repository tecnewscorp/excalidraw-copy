import { expect, test } from 'vitest';
import { createFolder, details, setGrant } from '../lib/nodes.ts';
import { previewOf } from '../lib/preview.ts';
import { createShare, listShares, sharePreview, unlockShare } from '../lib/shares.ts';
import { downloadUrl, previewUrl } from '../lib/uploads.ts';
import { as, inspectAll, newOrg, upload } from './helpers.ts';

const status = (s: number) => expect.objectContaining({ status: s });

test('só formatos seguros têm visualização, pela extensão e com limite', () => {
  expect(previewOf('Foto.JPG', 10)).toEqual({ kind: 'image', type: 'image/jpeg' });
  expect(previewOf('a.b.pdf', 10)?.kind).toBe('pdf');
  for (const name of ['x.html', 'x.svg', 'x.pdf.exe', 'x.js', 'pdf', 'x.constructor', 'x.docx']) expect(previewOf(name, 10), name).toBeNull();
  expect(previewOf('x.pdf', 51 * 1024 * 1024)).toBeNull();
  expect(previewOf('x.txt', 0)).toBeNull();
});

test('visualizar respeita acesso, antivírus e versão, e entra no histórico', async () => {
  const { owner, member } = await newOrg(), other = await newOrg();
  const folder = await as(owner, createFolder, null, 'Pasta');
  const { nodeId } = await upload(owner, folder, 'nota.txt', Buffer.from('um'));
  await expect(as(owner, previewUrl, nodeId)).rejects.toEqual(status(409));
  await upload(owner, folder, 'nota.txt', Buffer.from('dois'));
  await inspectAll();
  await expect(as(member, previewUrl, nodeId)).rejects.toEqual(status(404));
  await expect(as(other.owner, previewUrl, nodeId)).rejects.toEqual(status(404));
  await as(owner, setGrant, folder, member.userId, 1);
  const r = await fetch((await as(member, previewUrl, nodeId)).url);
  expect(await r.text()).toBe('dois');
  // O storage continua entregando como anexo, com o tipo da nossa lista.
  expect(r.headers.get('content-disposition')).toMatch(/^attachment/);
  expect(r.headers.get('content-type')).toMatch(/^text\/plain/);
  expect(await (await fetch((await as(member, previewUrl, nodeId, 1)).url)).text()).toBe('um');
  expect((await as(owner, details, nodeId)).events!.slice(0, 2)).toMatchObject([{ type: 'file.viewed', data: { version: 1 } }, { type: 'file.viewed', data: { version: 2 } }]);
  await upload(owner, folder, 'nota.txt', Buffer.from('MALWARE'));
  await inspectAll();
  await expect(as(owner, previewUrl, nodeId, undefined, true)).rejects.toEqual(status(403));
});

test('página HTML enviada por terceiro só baixa', async () => {
  const { owner } = await newOrg();
  const { nodeId } = await upload(owner, null, 'pagina.html', Buffer.from('<script>alert(1)</script>'));
  await inspectAll();
  await expect(as(owner, previewUrl, nodeId)).rejects.toEqual(status(415));
  expect((await fetch(await as(owner, downloadUrl, nodeId))).headers.get('content-disposition')).toMatch(/^attachment/);
});

test('visitante visualiza pelo link só o que o link alcança', async () => {
  const { owner } = await newOrg();
  const folder = await as(owner, createFolder, null, 'Fora');
  const inside = await upload(owner, folder, 'a.txt', Buffer.from('dentro'));
  const outside = await upload(owner, null, 'b.txt', Buffer.from('fora'));
  await inspectAll();
  const { url } = await as(owner, createShare, folder, { days: 1, password: 'girassol' });
  const token = url.split('/s/')[1]!;
  await expect(sharePreview(token, undefined, inside.nodeId, false)).rejects.toEqual(status(403));
  const pass = (await unlockShare(token, 'girassol')).split(';')[0]!.split('=')[1]!;
  expect(await (await fetch((await sharePreview(token, pass, inside.nodeId, false)).url)).text()).toBe('dentro');
  await expect(sharePreview(token, pass, outside.nodeId, false)).rejects.toEqual(status(404));
  expect((await as(owner, details, inside.nodeId)).events![0]).toMatchObject({ type: 'share.viewed', actor: null });
  expect((await as(owner, listShares, folder)).shares[0]).toMatchObject({ downloads: 0 });
});
