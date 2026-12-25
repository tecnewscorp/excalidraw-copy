import { z } from 'zod';
import { route } from '../../../../lib/http.ts';
import { invite } from '../../../../lib/team.ts';

const input = z.object({ name: z.string().trim().min(1).max(120), email: z.email().max(254), role: z.enum(['owner', 'admin', 'member']) });

export const POST = route(async (tx, req) => invite(tx, input.parse(await req.json())));
