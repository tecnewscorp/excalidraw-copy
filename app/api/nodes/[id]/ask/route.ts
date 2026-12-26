import { z } from 'zod';
import { ask } from '../../../../../lib/ask.ts';
import { sessionRoute } from '../../../../../lib/http.ts';
import { versionParam } from '../../../../../lib/schemas.ts';

const body = z.strictObject({ question: z.string().trim().min(1).max(1000) });

export const POST = sessionRoute(async (session, req, p) =>
  ask(session, p.id!, body.parse(await req.json()).question, versionParam(req), req.nextUrl.searchParams.get('confirm') === '1'));
