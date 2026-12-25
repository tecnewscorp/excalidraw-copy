import { z } from 'zod';
import { route } from '../../../lib/http.ts';
import { beginUpload } from '../../../lib/uploads.ts';

const input = z.object({
  parentId: z.uuid().nullable(),
  name: z.string(),
  size: z.number().int().min(0),
  mime: z.string().max(255).regex(/^[\w.+-]+\/[\w.+-]+$/).catch('application/octet-stream'),
  lastModified: z.number().int().min(0),
});

export const POST = route(async (tx, req) => beginUpload(tx, input.parse(await req.json())));
