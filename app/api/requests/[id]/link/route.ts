import { route } from '../../../../../lib/http.ts';
import { rotateLink } from '../../../../../lib/requests.ts';

export const POST = route((tx, _req, p) => rotateLink(tx, p.id!));
