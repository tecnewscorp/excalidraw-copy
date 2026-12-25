import { portalRoute } from '../../../../lib/http.ts';
import { portalView } from '../../../../lib/portal.ts';

export const GET = portalRoute((tx) => portalView(tx));
