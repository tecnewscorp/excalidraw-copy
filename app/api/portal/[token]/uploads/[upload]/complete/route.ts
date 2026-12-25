import { portalRoute } from '../../../../../../../lib/http.ts';
import { completePortalUpload } from '../../../../../../../lib/portal.ts';

export const POST = portalRoute((tx, _req, p) => completePortalUpload(tx, p.upload!));
