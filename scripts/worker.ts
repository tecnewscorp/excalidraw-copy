import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { renewNext } from '../lib/billing.ts';
import { deleteNextObject, expireNextUpload, inspectNextVersion, openNextRoutine, purgeExpired, queueReminders, sendNextEmail } from '../lib/jobs.ts';

// Um laço por tarefa: verificar um arquivo grande não atrasa um email de acesso.
const JOBS: [(pool: pg.Pool) => Promise<boolean>, idleSeconds: number][] = [
  [(p) => sendNextEmail(p), 2], [(p) => inspectNextVersion(p), 2], [expireNextUpload, 60], [(p) => deleteNextObject(p), 5],
  [(p) => openNextRoutine(p), 60], [(p) => queueReminders(p), 60], [(p) => renewNext(p), 60], [purgeExpired, 3600],
];
const pool = new pg.Pool({ connectionString: process.env.WORKER_DATABASE_URL, max: JOBS.length });
pool.on('error', (e) => console.error('conexão ociosa perdida', e.message));
const stop = new AbortController();
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => stop.abort());

console.log('worker ativo');
await Promise.all(JOBS.map(async ([job, idle]) => {
  while (!stop.signal.aborted) {
    const busy = await job(pool).catch((e) => { console.error('tarefa falhou', e); return false; });
    if (!busy) await sleep(idle * 1000, undefined, { signal: stop.signal }).catch(() => {});
  }
}));
await pool.end();
