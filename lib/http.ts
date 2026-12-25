import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { withTenant, type Tx } from './db.ts';
import { AppError, notFound } from './errors.ts';
import { COOKIE, unseal } from './session.ts';

// Em rotas sem segmento dinâmico o Next não envia params em tempo de execução.
type Ctx = { params: Promise<Record<string, string>> };

/** Trata erros e bloqueia escrita vinda de outra origem. */
export const handler = (fn: (req: NextRequest, ctx: Ctx) => Promise<Response>) => async (req: NextRequest, ctx: Ctx) => {
  try {
    if (req.method !== 'GET' && req.headers.get('origin') !== process.env.APP_ORIGIN) throw new AppError(403, 'Origem não autorizada.');
    return await fn(req, ctx);
  } catch (e) {
    if (e instanceof AppError) return Response.json({ error: e.message }, { status: e.status });
    if (e instanceof z.ZodError || e instanceof SyntaxError) return Response.json({ error: 'Dados inválidos.' }, { status: 400 });
    console.error(e);
    return Response.json({ error: 'Algo falhou do nosso lado. Tente novamente.' }, { status: 500 });
  }
};

/** Rota autenticada: roda inteira dentro do contexto do cliente. */
export const route = (fn: (tx: Tx, req: NextRequest, params: Record<string, string>) => Promise<unknown>) =>
  handler(async (req, ctx) => {
    const session = unseal(req.cookies.get(COOKIE)?.value);
    if (!session) throw new AppError(401, 'Entre para continuar.');
    const params = (await ctx.params) ?? {};
    if (params.id && !z.uuid().safeParse(params.id).success) throw notFound();
    const result = await withTenant(session, (tx) => fn(tx, req, params));
    return result instanceof Response ? result : Response.json(result ?? { ok: true });
  });
