import { z } from 'zod';
import { route } from '../../../../lib/http.ts';
import { reviewItem } from '../../../../lib/requests.ts';

const input = z.object({ status: z.enum(['accepted', 'rejected']), note: z.string().trim().max(500).default('') });

export const PATCH = route(async (tx, req, p) => {
  const b = input.parse(await req.json());
  await reviewItem(tx, p.id!, b.status, b.note);
});
