import { z } from 'zod';
import { route } from '../../../../../lib/http.ts';
import { createRoutine } from '../../../../../lib/requests.ts';
import { checklist } from '../../../../../lib/schemas.ts';

const input = z.object({ ...checklist, dueDay: z.number().int().min(1).max(28) });

export const POST = route(async (tx, req, p) => createRoutine(tx, p.id!, input.parse(await req.json())));
