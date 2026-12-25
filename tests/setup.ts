import pg from 'pg';
import { migrate } from '../scripts/migrate.ts';

export default async function () {
  const root = new URL(process.env.DATABASE_ADMIN_URL!);
  root.pathname = '/postgres';
  const db = new pg.Client({ connectionString: root.href });
  await db.connect();
  await db.query('drop database if exists acervo_test with (force)');
  await db.query('create database acervo_test');
  await db.end();
  await migrate(process.env.DATABASE_ADMIN_URL!);
}
