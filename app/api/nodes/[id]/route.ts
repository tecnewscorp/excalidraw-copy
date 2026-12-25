import { z } from 'zod';
import { route } from '../../../../lib/http.ts';
import { details, move, rename, trash } from '../../../../lib/nodes.ts';

export const GET = route((tx, _req, p) => details(tx, p.id!));

export const PATCH = route(async (tx, req, p) => {
  const b = z.union([z.strictObject({ name: z.string() }), z.strictObject({ parentId: z.uuid().nullable() })]).parse(await req.json());
  if ('name' in b) await rename(tx, p.id!, b.name);
  else await move(tx, p.id!, b.parentId);
});

export const DELETE = route((tx, _req, p) => trash(tx, p.id!));
