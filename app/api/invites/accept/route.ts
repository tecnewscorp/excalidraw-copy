import { z } from 'zod';
import { handler } from '../../../../lib/http.ts';
import { acceptInvite, sessionCookie } from '../../../../lib/session.ts';

export const POST = handler(async (req) => {
  const { token } = z.object({ token: z.string().max(200) }).parse(await req.json());
  return Response.json({ ok: true }, { headers: { 'set-cookie': sessionCookie(await acceptInvite(token)) } });
});
