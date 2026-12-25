import { route } from '../../../../../lib/http.ts';
import { cancelInvite } from '../../../../../lib/team.ts';

export const DELETE = route((tx, _req, p) => cancelInvite(tx, p.id!));
