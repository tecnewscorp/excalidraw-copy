import { z } from 'zod';
import { route } from '../../../../lib/http.ts';
import { details, rename, trash } from '../../../../lib/nodes.ts';

export const GET = route((tx, _req, p) => details(tx, p.id!));

export const PATCH = route(async (tx, req, p) => {
  await rename(tx, p.id!, z.strictObject({ name: z.string() }).parse(await req.json()).name);
});

export const DELETE = route((tx, _req, p) => trash(tx, p.id!));
