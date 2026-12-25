import { z } from 'zod';
import { route } from '../../../../../lib/http.ts';
import { createRequest } from '../../../../../lib/requests.ts';
import { checklist } from '../../../../../lib/schemas.ts';

const input = z.object({ ...checklist, period: z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/), due: z.iso.date() });

export const POST = route(async (tx, req, p) => ({ id: await createRequest(tx, p.id!, input.parse(await req.json())) }));
