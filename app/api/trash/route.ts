import { route } from '../../../lib/http.ts';
import { listTrash } from '../../../lib/nodes.ts';

export const GET = route(async (tx) => ({ items: await listTrash(tx) }));
