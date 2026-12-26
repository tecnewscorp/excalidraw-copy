import { publicRoute } from '../../../../../../../lib/http.ts';
import { PASS_COOKIE, shareDownload } from '../../../../../../../lib/shares.ts';

export const GET = publicRoute(async (req, p) => new Response(null, {
  status: 302,
  headers: { location: await shareDownload(p.token!, req.cookies.get(PASS_COOKIE)?.value, p.id!, req.nextUrl.searchParams.get('confirm') === '1') },
}));
