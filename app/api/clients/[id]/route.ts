import { route } from '../../../../lib/http.ts';
import { clientDetails, updateContact } from '../../../../lib/requests.ts';
import { contact } from '../../../../lib/schemas.ts';

export const GET = route((tx, _req, p) => clientDetails(tx, p.id!));
export const PATCH = route(async (tx, req, p) => updateContact(tx, p.id!, contact.parse(await req.json())));
