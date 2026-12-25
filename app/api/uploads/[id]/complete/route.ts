import { route } from '../../../../../lib/http.ts';
import { completeUpload } from '../../../../../lib/uploads.ts';

export const POST = route((tx, _req, p) => completeUpload(tx, p.id!));
