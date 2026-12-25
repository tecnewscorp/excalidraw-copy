import { portalRoute } from '../../../../../../../lib/http.ts';
import { declareNone } from '../../../../../../../lib/portal.ts';

export const POST = portalRoute((tx, _req, p) => declareNone(tx, p.item!));
