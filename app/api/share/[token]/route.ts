import { z } from 'zod';
import { publicRoute } from '../../../../lib/http.ts';
import { PASS_COOKIE, unlockShare, viewShare } from '../../../../lib/shares.ts';

export const GET = publicRoute(async (req, p) => Response.json(
  await viewShare(p.token!, req.cookies.get(PASS_COOKIE)?.value, z.uuid().nullable().parse(req.nextUrl.searchParams.get('folder')))));

export const POST = publicRoute(async (req, p) => {
  const { password } = z.object({ password: z.string().min(1).max(128) }).parse(await req.json());
  return Response.json({ ok: true }, { headers: { 'set-cookie': await unlockShare(p.token!, password) } });
});
