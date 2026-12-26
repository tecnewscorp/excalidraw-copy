import { z } from 'zod';
import { route } from '../../../../lib/http.ts';
import { moveAll } from '../../../../lib/move.ts';

const input = z.strictObject({ ids: z.array(z.uuid()).min(1).max(200), parentId: z.uuid().nullable() });

export const POST = route(async (tx, req) => {
  const b = input.parse(await req.json());
  return moveAll(tx, b.ids, b.parentId);
});
