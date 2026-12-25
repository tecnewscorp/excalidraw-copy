import { route } from '../../../../lib/http.ts';
import { abortUpload } from '../../../../lib/uploads.ts';

export const DELETE = route((tx, _req, p) => abortUpload(tx, p.id!));
