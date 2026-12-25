import { z } from 'zod';
import { route } from '../../../../lib/http.ts';
import { setRoutineActive } from '../../../../lib/requests.ts';

export const PATCH = route(async (tx, req, p) => setRoutineActive(tx, p.id!, z.object({ active: z.boolean() }).parse(await req.json()).active));
