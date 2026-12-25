import { z } from 'zod';
import { pool } from '../../../lib/db.ts';
import { AppError } from '../../../lib/errors.ts';
import { handler } from '../../../lib/http.ts';
import { COOKIE, MAX_AGE, devLoginEnabled, seal } from '../../../lib/session.ts';

const cookie = (value: string, age: number) =>
  `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${process.env.APP_ORIGIN?.startsWith('https:') ? '; Secure' : ''}`;

export const POST = handler(async (req) => {
  if (!devLoginEnabled()) throw new AppError(404, 'Login de desenvolvimento desativado.');
  const { email } = z.object({ email: z.email() }).parse(await req.json());
  const { rows } = await pool.query('select user_id, org_id from login_lookup($1)', [email]);
  if (!rows[0]) throw new AppError(401, 'Não há conta com esse email.');
  return Response.json({ ok: true }, { headers: { 'set-cookie': cookie(seal({ userId: rows[0].user_id, orgId: rows[0].org_id }), MAX_AGE) } });
});

export const DELETE = handler(async () => Response.json({ ok: true }, { headers: { 'set-cookie': cookie('', 0) } }));
