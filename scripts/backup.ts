// Envia ao bucket de backup os dumps cifrados do banco e uma cópia dos arquivos.
// Uso: node scripts/backup.ts            laço contínuo
//      node scripts/backup.ts list       backups do banco disponíveis
//      node scripts/backup.ts fetch NOME baixa e decifra em /backup/restore.dump
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { CopyObjectCommand, DeleteObjectCommand, GetObjectCommand, paginateListObjectsV2, PutObjectCommand } from '@aws-sdk/client-s3';
import { bucket, s3 } from '../lib/storage.ts';

const DIR = '/backup';
const target = process.env.S3_BACKUP_BUCKET!;
const key = Buffer.from(process.env.BACKUP_KEY ?? '', 'hex');
const KEEP = 30 * 24 * 60 * 60 * 1000;
if (key.length !== 32 || !target || target === bucket) throw new Error('Defina BACKUP_KEY (32 bytes em hexadecimal) e S3_BACKUP_BUCKET, diferente de S3_BUCKET.');

async function list(Bucket: string, Prefix = '') {
  const found = new Map<string, number>();
  for await (const page of paginateListObjectsV2({ client: s3 }, { Bucket, Prefix }))
    for (const o of page.Contents ?? []) found.set(o.Key!.slice(Prefix.length), o.LastModified!.getTime());
  return found;
}
const remove = (Key: string) => s3.send(new DeleteObjectCommand({ Bucket: target, Key }));

// Formato: 12 bytes de IV, conteúdo, 16 bytes de autenticação (AES 256 GCM).
async function uploadDump(name: string) {
  const sealed = `${DIR}/${name}.enc`;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  await writeFile(sealed, iv);
  await pipeline(createReadStream(`${DIR}/${name}`), cipher, createWriteStream(sealed, { flags: 'a' }));
  await writeFile(sealed, cipher.getAuthTag(), { flag: 'a' });
  await s3.send(new PutObjectCommand({ Bucket: target, Key: `db/${name}.enc`, Body: createReadStream(sealed), ContentLength: (await stat(sealed)).size }));
  await rm(sealed);
  await rm(`${DIR}/${name}`);
  console.log(`backup enviado: ${name}`);
}

async function fetchDump(name: string) {
  const sealed = `${DIR}/restore.enc`;
  const r = await s3.send(new GetObjectCommand({ Bucket: target, Key: `db/${name}` }));
  await pipeline(r.Body as Readable, createWriteStream(sealed));
  const { size } = await stat(sealed);
  const file = await open(sealed);
  const iv = Buffer.alloc(12), tag = Buffer.alloc(16);
  await file.read(iv, 0, 12, 0);
  await file.read(tag, 0, 16, size - 16);
  await file.close();
  const decipher = createDecipheriv('aes-256-gcm', key, iv).setAuthTag(tag);
  // Só recebe o nome final depois que a autenticação confere.
  await pipeline(createReadStream(sealed, { start: 12, end: size - 17 }), decipher, createWriteStream(`${DIR}/restore.partial`));
  await rename(`${DIR}/restore.partial`, `${DIR}/restore.dump`);
  await rm(sealed);
}

/** Copia arquivos novos. O que some da origem fica 30 dias no backup, contados por um marcador. */
async function mirrorFiles() {
  const [source, copies, gone] = [await list(bucket), await list(target, 'files/'), await list(target, 'removed/')];
  for (const k of source.keys()) {
    if (!copies.has(k)) await s3.send(new CopyObjectCommand({ Bucket: target, Key: `files/${k}`, CopySource: `${bucket}/${encodeURIComponent(k)}` }));
    if (gone.has(k)) await remove(`removed/${k}`);
  }
  for (const k of copies.keys()) {
    if (source.has(k)) continue;
    const since = gone.get(k);
    if (since === undefined) await s3.send(new PutObjectCommand({ Bucket: target, Key: `removed/${k}`, Body: '1' }));
    else if (Date.now() - since > KEEP) { await remove(`files/${k}`); await remove(`removed/${k}`); }
  }
}

const [command, name] = process.argv.slice(2);
if (command === 'list') {
  for (const k of [...(await list(target, 'db/')).keys()].sort()) console.log(k);
} else if (command === 'fetch' && name) {
  await fetchDump(name);
} else {
  const stop = new AbortController();
  for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => stop.abort());
  let mirrored = 0;
  while (!stop.signal.aborted) {
    try {
      for (const f of (await readdir(DIR)).filter((f) => /^acervo-.*\.dump$/.test(f)).sort()) await uploadDump(f);
      if (Date.now() - mirrored > 60 * 60_000) {
        await mirrorFiles();
        for (const [k, at] of await list(target, 'db/')) if (Date.now() - at > KEEP) await remove(`db/${k}`);
        mirrored = Date.now();
      }
    } catch (e) { console.error('backup falhou', e); }
    await sleep(30_000, undefined, { signal: stop.signal }).catch(() => {});
  }
}
