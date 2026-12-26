import { z } from 'zod';
import { route } from '../../../../../lib/http.ts';
import { purgeVersions } from '../../../../../lib/purge.ts';

const number = z.number().int().min(1).max(2 ** 31 - 1);

export const DELETE = route(async (tx, req, p) => {
  const b = z.strictObject({ from: number, to: number }).parse(await req.json());
  await purgeVersions(tx, p.id!, b.from, b.to);
});
