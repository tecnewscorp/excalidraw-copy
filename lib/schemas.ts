import { z } from 'zod';

export const contact = z.object({
  taxId: z.string().max(30),
  contactName: z.string().trim().min(1).max(120),
  contactEmail: z.email().max(254),
});
/** Estes nomes saem em emails nossos para terceiros: sem endereços, não servem para divulgar links. */
const displayName = z.string().trim().min(1).max(120)
  .refine((s) => !/[\u0000-\u001f<>@]|:\/\/|[\p{L}\d]\.\p{L}{2,}/u.test(s), 'Use só o nome, sem endereço de site ou email.');
export const signup = z.object({ name: displayName, org: displayName, email: z.email().max(254), source: z.enum(['direct', 'share']) });
export const checklist = { title: z.string().trim().min(1).max(120), items: z.array(z.string()).max(200) };
export const upload = z.object({
  name: z.string(),
  size: z.number().int().min(0),
  mime: z.string().max(255).regex(/^[\w.+-]+\/[\w.+-]+$/).catch('application/octet-stream'),
  lastModified: z.number().int().min(0),
});

export const versionParam = (req: { nextUrl: URL }) =>
  z.coerce.number().int().positive().max(2 ** 31 - 1).optional().parse(req.nextUrl.searchParams.get('version') ?? undefined);
