import { route } from '../../../../../lib/http.ts';
import { versionParam } from '../../../../../lib/schemas.ts';
import { previewUrl } from '../../../../../lib/uploads.ts';

export const GET = route((tx, req, p) => previewUrl(tx, p.id!, versionParam(req), req.nextUrl.searchParams.get('confirm') === '1'));
