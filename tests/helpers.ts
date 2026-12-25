import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { inspectNextVersion } from '../lib/jobs.ts';
import type { Scanner } from '../lib/antivirus.ts';
import { withTenant, type Role, type Session, type Tx } from '../lib/db.ts';
import { beginUpload, completeUpload } from '../lib/uploads.ts';

export const admin = new pg.Pool({ connectionString: process.env.DATABASE_ADMIN_URL, max: 2 });
export const workerPool = new pg.Pool({ connectionString: process.env.WORKER_DATABASE_URL, max: 2 });

export async function newOrg() {
  const { rows } = await admin.query("insert into organizations (name) values ('Org') returning id");
  const orgId = rows[0].id as string;
  const join = async (role: Role): Promise<Session> => {
    const u = await admin.query('insert into users (email, name) values ($1, $2) returning id', [`${randomUUID()}@t.com`, role]);
    await admin.query('insert into memberships values ($1, $2, $3)', [orgId, u.rows[0].id, role]);
    return { orgId, userId: u.rows[0].id };
  };
  return { orgId, owner: await join('owner'), member: await join('member'), join };
}

export const as = <A extends unknown[], R>(s: Session, fn: (tx: Tx, ...a: A) => Promise<R>, ...args: A) =>
  withTenant(s, (tx) => fn(tx, ...args));

export async function putParts(plan: { partSize: number; parts: { number: number; url: string }[] }, body: Buffer) {
  for (const p of plan.parts) {
    const r = await fetch(p.url, { method: 'PUT', body: new Uint8Array(body.subarray((p.number - 1) * plan.partSize, p.number * plan.partSize)) });
    if (!r.ok) throw new Error(`PUT ${r.status}: ${await r.text()}`);
  }
}

export const spec = (parentId: string | null, name: string, body: Buffer) =>
  ({ parentId, name, size: body.length, mime: 'text/plain', lastModified: 1 });

export async function upload(s: Session, parentId: string | null, name: string, body: Buffer) {
  const plan = await as(s, beginUpload, spec(parentId, name, body));
  await putParts(plan, body);
  return as(s, completeUpload, plan.id);
}

/** Antivírus de teste: acusa qualquer conteúdo com a palavra MALWARE. */
export function fakeScanner(): Scanner {
  let text = '';
  return {
    write: async (c) => { text += Buffer.from(c).toString('latin1'); },
    end: async () => (text.includes('MALWARE') ? { status: 'infected', detail: 'Teste' } : { status: 'clean', detail: null }),
  };
}
export async function inspectAll(scanner: (size: number) => Scanner = fakeScanner) { while (await inspectNextVersion(workerPool, scanner)); }
