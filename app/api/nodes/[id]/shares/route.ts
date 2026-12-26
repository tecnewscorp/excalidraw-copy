import { z } from 'zod';
import { route } from '../../../../../lib/http.ts';
import { createShare, listShares } from '../../../../../lib/shares.ts';

const input = z.object({
  days: z.number().int().min(1).max(365).nullable(),
  password: z.string().max(128).refine((p) => !p || p.length >= 6, 'Use uma senha com 6 caracteres ou mais.'),
});

export const GET = route((tx, _req, p) => listShares(tx, p.id!));

export const POST = route(async (tx, req, p) => createShare(tx, p.id!, input.parse(await req.json())));
