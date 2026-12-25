import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { expireNextUpload, hashNextVersion } from '../lib/jobs.ts';

const pool = new pg.Pool({ connectionString: process.env.WORKER_DATABASE_URL, max: 2 });
let running = true;
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => { running = false; });

console.log('worker ativo');
while (running) {
  let busy = false;
  for (const job of [hashNextVersion, expireNextUpload]) {
    try {
      busy = (await job(pool)) || busy;
    } catch (e) {
      console.error(`${job.name} falhou`, e);
    }
  }
  if (!busy) await sleep(2000);
}
await pool.end();
