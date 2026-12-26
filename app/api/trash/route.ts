import { route } from '../../../lib/http.ts';
import { listTrash } from '../../../lib/nodes.ts';
import { spaceOf } from '../../../lib/plan.ts';
import { recentlyPurged } from '../../../lib/purge.ts';

export const GET = route(async (tx) => ({
  items: await listTrash(tx), canEmpty: tx.role !== 'member', purged: await recentlyPurged(tx), space: await spaceOf(tx.q, tx.session.orgId),
}));
