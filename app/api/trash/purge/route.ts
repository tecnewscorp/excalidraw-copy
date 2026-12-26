import { z } from 'zod';
import { route } from '../../../../lib/http.ts';
import { emptyTrash, trashSummary } from '../../../../lib/purge.ts';

export const GET = route((tx) => trashSummary(tx));

export const POST = route(async (tx, req) => {
  const { before } = z.object({ before: z.string().regex(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?[+-]\d\d(:\d\d)?$/) }).parse(await req.json());
  await emptyTrash(tx, before);
});
