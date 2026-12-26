import { z } from 'zod';
import { AppError } from '../../../lib/errors.ts';
import { handler } from '../../../lib/http.ts';
import { signupOpen } from '../../../lib/plan.ts';
import { signup } from '../../../lib/schemas.ts';
import { requestSignup } from '../../../lib/session.ts';

export const POST = handler(async (req) => {
  if (!signupOpen()) throw new AppError(403, 'O cadastro está fechado no momento.');
  const parsed = signup.safeParse(await req.json());
  if (!parsed.success) {
    const issue = parsed.error.issues.find((i) => i.code === 'custom');
    if (issue) throw new AppError(400, issue.message);
    throw parsed.error as z.ZodError;
  }
  await requestSignup(parsed.data);
  return Response.json({ ok: true });
});
