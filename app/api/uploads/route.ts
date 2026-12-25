import { z } from 'zod';
import { route } from '../../../lib/http.ts';
import { upload } from '../../../lib/schemas.ts';
import { beginUpload } from '../../../lib/uploads.ts';

const input = upload.extend({ parentId: z.uuid().nullable() });

export const POST = route(async (tx, req) => beginUpload(tx, input.parse(await req.json())));
