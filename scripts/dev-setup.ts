// Prepara o ambiente LOCAL: banco, senhas de desenvolvimento, bucket e dados de exemplo.
import pg from 'pg';
import { CreateBucketCommand, HeadBucketCommand } from '@aws-sdk/client-s3';
import { bucket, s3 } from '../lib/storage.ts';
import { allowBrowserUploads, provisionDatabase } from './provision.ts';

if (process.env.NODE_ENV === 'production') throw new Error('dev:setup não roda em produção');

const adminUrl = process.env.DATABASE_ADMIN_URL!;
const target = new URL(adminUrl);
const dbName = target.pathname.slice(1);
const root = new URL(adminUrl);
root.pathname = '/postgres';

const server = new pg.Client({ connectionString: root.href });
await server.connect();
const exists = await server.query('select 1 from pg_database where datname = $1', [dbName]);
if (!exists.rowCount) await server.query(`create database ${pg.escapeIdentifier(dbName)}`);
await server.end();

await provisionDatabase();

const db = new pg.Client({ connectionString: adminUrl });
await db.connect();
if (!(await db.query('select 1 from organizations limit 1')).rowCount) {
  await db.query(`
    with org as (insert into organizations (name) values ('Contabilidade Horizonte') returning id),
    u as (insert into users (email, name) values
      ('ana@exemplo.com', 'Ana Prado'), ('bruno@exemplo.com', 'Bruno Lima') returning id, email)
    insert into memberships select org.id, u.id, case u.email when 'ana@exemplo.com' then 'owner' else 'member' end from org, u`);
}
await db.end();

try {
  await s3.send(new HeadBucketCommand({ Bucket: bucket }));
} catch {
  await s3.send(new CreateBucketCommand({ Bucket: bucket }));
}
await allowBrowserUploads();
console.log('Pronto. Entre com ana@exemplo.com (dona) ou bruno@exemplo.com (membro). O link de acesso aparece no terminal do worker.');
