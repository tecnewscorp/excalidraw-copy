import { z } from 'zod';
import { aiState, setAiEnabled } from '../../../lib/ask.ts';
import { route } from '../../../lib/http.ts';

export const GET = route((tx) => aiState(tx));

export const PATCH = route(async (tx, req) => setAiEnabled(tx, z.strictObject({ enabled: z.boolean() }).parse(await req.json()).enabled));
