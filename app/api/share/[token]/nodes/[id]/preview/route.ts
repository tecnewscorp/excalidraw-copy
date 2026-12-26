import { publicRoute } from '../../../../../../../lib/http.ts';
import { PASS_COOKIE, sharePreview } from '../../../../../../../lib/shares.ts';

export const GET = publicRoute(async (req, p) => Response.json(
  await sharePreview(p.token!, req.cookies.get(PASS_COOKIE)?.value, p.id!, req.nextUrl.searchParams.get('confirm') === '1')));
