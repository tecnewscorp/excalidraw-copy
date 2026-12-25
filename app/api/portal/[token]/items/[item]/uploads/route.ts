import { portalRoute } from '../../../../../../../lib/http.ts';
import { beginPortalUpload } from '../../../../../../../lib/portal.ts';
import { upload } from '../../../../../../../lib/schemas.ts';

export const POST = portalRoute(async (tx, req, p) => beginPortalUpload(tx, p.item!, upload.parse(await req.json())));
