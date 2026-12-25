import { z } from 'zod';
import { route } from '../../../../../lib/http.ts';
import { setGrant } from '../../../../../lib/nodes.ts';

export const PUT = route(async (tx, req, p) => {
  const b = z.object({ userId: z.uuid(), level: z.number().int().min(0).max(3) }).parse(await req.json());
  await setGrant(tx, p.id!, b.userId, b.level);
});
