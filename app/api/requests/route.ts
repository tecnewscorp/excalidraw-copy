import { route } from '../../../lib/http.ts';
import { listRequests } from '../../../lib/requests.ts';

export const GET = route(async (tx) => ({ requests: await listRequests(tx) }));
