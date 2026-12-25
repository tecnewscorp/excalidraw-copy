import { z } from 'zod';
import { route } from '../../../lib/http.ts';
import { createFolder, listFolder } from '../../../lib/nodes.ts';

export const GET = route((tx, req) => listFolder(tx, z.uuid().nullable().parse(req.nextUrl.searchParams.get('parent'))));

export const POST = route(async (tx, req) => {
  const b = z.object({ parentId: z.uuid().nullable(), name: z.string() }).parse(await req.json());
  return { id: await createFolder(tx, b.parentId, b.name) };
});
