import { route } from '../../../../../lib/http.ts';
import { versionParam } from '../../../../../lib/schemas.ts';
import { downloadUrl } from '../../../../../lib/uploads.ts';

export const GET = route(async (tx, req, p) => new Response(null, {
  status: 302,
  headers: { location: await downloadUrl(tx, p.id!, versionParam(req), req.nextUrl.searchParams.get('confirm') === '1'), 'cache-control': 'no-store' },
}));
