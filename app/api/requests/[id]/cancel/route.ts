import { route } from '../../../../../lib/http.ts';
import { cancelRequest } from '../../../../../lib/requests.ts';

export const POST = route((tx, _req, p) => cancelRequest(tx, p.id!));
