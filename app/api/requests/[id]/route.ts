import { route } from '../../../../lib/http.ts';
import { requestDetails } from '../../../../lib/requests.ts';

export const GET = route((tx, _req, p) => requestDetails(tx, p.id!));
