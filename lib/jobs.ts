import { createHash } from 'node:crypto';
import type pg from 'pg';
import { discard, readObject } from './storage.ts';

async function inTx<T>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    const r = await fn(c);
    await c.query('commit');
    return r;
  } catch (e) {
    await c.query('rollback');
    throw e;
  } finally {
    c.release();
  }
}

/** Calcula no servidor o SHA 256 de uma versão pendente. Devolve false se não havia trabalho. */
export function hashNextVersion(pool: pg.Pool) {
  return inTx(pool, async (c) => {
    const { rows } = await c.query(`select id, org_id, node_id, number, storage_key from versions
      where sha256 is null and hash_attempts < 10 order by hash_attempts, created_at limit 1 for update skip locked`);
    const v = rows[0];
    if (!v) return false;
    let sha256: string;
    try {
      const hash = createHash('sha256');
      for await (const chunk of await readObject(v.storage_key)) hash.update(chunk);
      sha256 = hash.digest('hex');
    } catch (e) {
      console.error(`hash falhou para a versão ${v.id}`, e);
      await c.query('update versions set hash_attempts = hash_attempts + 1 where id = $1', [v.id]);
      return true;
    }
    await c.query('update versions set sha256 = $2, hashed_at = now() where id = $1', [v.id, sha256]);
    await c.query("insert into events (org_id, node_id, type, data) values ($1, $2, 'version.hashed', $3)",
      [v.org_id, v.node_id, { version: v.number, sha256 }]);
    return true;
  });
}

/** Remove do storage as partes de um envio abandonado. */
export function expireNextUpload(pool: pg.Pool) {
  return inTx(pool, async (c) => {
    const { rows } = await c.query(`select id, storage_key, multipart_id from uploads
      where status = 'open' and expires_at < now() order by expires_at limit 1 for update skip locked`);
    if (!rows[0]) return false;
    await discard(rows[0].storage_key, rows[0].multipart_id);
    await c.query("update uploads set status = 'aborted' where id = $1", [rows[0].id]);
    return true;
  });
}
