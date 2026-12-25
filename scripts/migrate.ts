import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

export async function migrate(url: string) {
  const db = new pg.Client({ connectionString: url });
  await db.connect();
  try {
    await db.query('select pg_advisory_lock(7431)');
    await db.query('create table if not exists schema_migrations (name text primary key, applied_at timestamptz default now())');
    const dir = new URL('../db/migrations/', import.meta.url);
    for (const name of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
      const done = await db.query('select 1 from schema_migrations where name = $1', [name]);
      if (done.rowCount) continue;
      await db.query('begin');
      try {
        await db.query(await readFile(new URL(name, dir), 'utf8'));
        await db.query('insert into schema_migrations (name) values ($1)', [name]);
        await db.query('commit');
      } catch (e) {
        await db.query('rollback');
        throw e;
      }
      console.log(`aplicada ${name}`);
    }
  } finally {
    await db.end();
  }
}

if (import.meta.main) await migrate(process.env.DATABASE_ADMIN_URL!);
