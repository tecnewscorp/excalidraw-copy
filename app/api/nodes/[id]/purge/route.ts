import { route } from '../../../../../lib/http.ts';
import { nodeSummary, purgeNode } from '../../../../../lib/purge.ts';

export const GET = route((tx, _req, p) => nodeSummary(tx, p.id!));

export const POST = route((tx, _req, p) => purgeNode(tx, p.id!));
