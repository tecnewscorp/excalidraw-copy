import { z } from 'zod';
import { route } from '../../../../../lib/http.ts';
import { removeMember, setRole } from '../../../../../lib/team.ts';

export const PATCH = route(async (tx, req, p) => setRole(tx, p.id!, z.object({ role: z.enum(['owner', 'admin', 'member']) }).parse(await req.json()).role));
export const DELETE = route((tx, _req, p) => removeMember(tx, p.id!));
