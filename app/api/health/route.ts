import { pool } from '../../../lib/db.ts';

export const dynamic = 'force-dynamic';
export const GET = () => pool.query('select 1').then(
  () => Response.json({ ok: true }, { headers: { 'cache-control': 'no-store' } }),
  () => Response.json({ ok: false }, { status: 503 }),
);
