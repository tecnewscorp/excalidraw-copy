import { z } from 'zod';
import { billing, setCanceling, setPacks, subscribe } from '../../../lib/billing.ts';
import { route } from '../../../lib/http.ts';
import { PACK } from '../../../lib/plan.ts';

/** amount é o valor em centavos que a pessoa viu e confirmou. */
const order = z.strictObject({ packs: z.number().int().min(0).max(PACK.max), amount: z.number().int().min(0) });

export const GET = route((tx) => billing(tx));

export const POST = route(async (tx, req) => {
  const b = order.parse(await req.json());
  await subscribe(tx, b.packs, b.amount);
});

export const PATCH = route(async (tx, req) => {
  const b = z.union([order, z.strictObject({ canceling: z.boolean() })]).parse(await req.json());
  if ('canceling' in b) await setCanceling(tx, b.canceling);
  else await setPacks(tx, b.packs, b.amount);
});
