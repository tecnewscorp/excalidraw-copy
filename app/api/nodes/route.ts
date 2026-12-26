import { z } from 'zod';
import { route } from '../../../lib/http.ts';
import { hasPublicLink } from '../../../lib/move.ts';
import { spaceOf } from '../../../lib/plan.ts';
import { createFolder, listFolder } from '../../../lib/nodes.ts';

export const GET = route(async (tx, req) => {
  const parent = z.uuid().nullable().parse(req.nextUrl.searchParams.get('parent'));
  return { ...(await listFolder(tx, parent)), publicLink: await hasPublicLink(tx, parent), space: await spaceOf(tx.q, tx.session.orgId) };
});

export const POST = route(async (tx, req) => {
  const b = z.object({ parentId: z.uuid().nullable(), name: z.string() }).parse(await req.json());
  return { id: await createFolder(tx, b.parentId, b.name) };
});
