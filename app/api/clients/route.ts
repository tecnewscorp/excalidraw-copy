import { z } from 'zod';
import { route } from '../../../lib/http.ts';
import { createClient, listClients } from '../../../lib/requests.ts';
import { contact } from '../../../lib/schemas.ts';

export const GET = route((tx) => listClients(tx));

export const POST = route(async (tx, req) => {
  const { name, ...c } = contact.extend({ name: z.string() }).parse(await req.json());
  return { id: await createClient(tx, name, c) };
});
