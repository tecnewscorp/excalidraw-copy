import { z } from 'zod';
import { AppError } from '../../../lib/errors.ts';
import { handler } from '../../../lib/http.ts';
import { COOKIE, endSession, requestLogin, sessionCookie, switchOrg } from '../../../lib/session.ts';

export const POST = handler(async (req) => {
  await requestLogin(z.object({ email: z.email().max(254) }).parse(await req.json()).email);
  return Response.json({ ok: true });
});

export const PUT = handler(async (req) => {
  const token = req.cookies.get(COOKIE)?.value;
  if (!token) throw new AppError(401, 'Entre para continuar.');
  await switchOrg(token, z.object({ orgId: z.uuid() }).parse(await req.json()).orgId);
  return Response.json({ ok: true });
});

export const DELETE = handler(async (req) => {
  const token = req.cookies.get(COOKIE)?.value;
  if (token) await endSession(token);
  return Response.json({ ok: true }, { headers: { 'set-cookie': sessionCookie('') } });
});
