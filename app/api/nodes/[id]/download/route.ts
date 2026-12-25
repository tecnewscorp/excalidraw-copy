import { z } from 'zod';
import { route } from '../../../../../lib/http.ts';
import { downloadUrl } from '../../../../../lib/uploads.ts';

export const GET = route(async (tx, req, p) => {
  const v = z.coerce.number().int().positive().max(2 ** 31 - 1).optional().parse(req.nextUrl.searchParams.get('version') ?? undefined);
  return new Response(null, { status: 302, headers: { location: await downloadUrl(tx, p.id!, v, req.nextUrl.searchParams.get('confirm') === '1'), 'cache-control': 'no-store' } });
});
