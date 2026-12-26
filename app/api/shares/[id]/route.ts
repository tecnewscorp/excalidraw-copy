import { route } from '../../../../lib/http.ts';
import { revokeShare } from '../../../../lib/shares.ts';

export const DELETE = route((tx, _req, p) => revokeShare(tx, p.id!));
