import { route } from '../../../lib/http.ts';
import { listTeam } from '../../../lib/team.ts';

export const GET = route((tx) => listTeam(tx));
