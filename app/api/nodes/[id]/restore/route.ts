import { route } from '../../../../../lib/http.ts';
import { restore } from '../../../../../lib/nodes.ts';

export const POST = route((tx, _req, p) => restore(tx, p.id!));
