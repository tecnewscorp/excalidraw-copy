import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { withPortal, withTenant, type PortalTx, type Session, type Tx } from './db.ts';
import { AppError, notFound } from './errors.ts';
import { overLimit } from './rate-limit.ts';
import { COOKIE, readSession } from './session.ts';

// Em rotas sem segmento dinâmico o Next não envia params em tempo de execução.
type Ctx = { params: Promise<Record<string, string>> };

// O túnel do Codespaces troca a origem por localhost; só a demonstração preenche DEMO_ORIGIN.
const allowedOrigin = (origin: string | null) => Boolean(origin) && (origin === process.env.APP_ORIGIN || origin === process.env.DEMO_ORIGIN);

/** Trata erros e bloqueia escrita vinda de outra origem. */
export const handler = (fn: (req: NextRequest, ctx: Ctx) => Promise<Response>) => async (req: NextRequest, ctx: Ctx) => {
  try {
    if (req.method !== 'GET' && !allowedOrigin(req.headers.get('origin'))) throw new AppError(403, 'Origem não autorizada.');
    if (overLimit(req)) throw new AppError(429, 'Muitas tentativas em pouco tempo. Aguarde alguns minutos.');
    return await fn(req, ctx);
  } catch (e) {
    if (e instanceof AppError) return Response.json({ error: e.message }, { status: e.status });
    if (e instanceof z.ZodError || e instanceof SyntaxError) return Response.json({ error: 'Dados inválidos.' }, { status: 400 });
    console.error(e);
    return Response.json({ error: 'Algo falhou do nosso lado. Tente novamente.' }, { status: 500 });
  }
};

async function readParams(ctx: Ctx) {
  const params = (await ctx.params) ?? {};
  for (const [name, value] of Object.entries(params)) if (name !== 'token' && !z.uuid().safeParse(value).success) throw notFound();
  return params;
}

/** Rota pública do cliente: o link assinado é a credencial. */
export const portalRoute = (fn: (tx: PortalTx, req: NextRequest, params: Record<string, string>) => Promise<unknown>) =>
  handler(async (req, ctx) => {
    const params = await readParams(ctx);
    const result = await withPortal(params.token ?? '', (tx) => fn(tx, req, params));
    return Response.json(result ?? { ok: true }, { headers: { 'cache-control': 'no-store' } });
  });

/** Rota pública de links compartilhados: o link assinado e a senha, se houver, são a credencial. */
export const publicRoute = (fn: (req: NextRequest, params: Record<string, string>) => Promise<Response>) =>
  handler(async (req, ctx) => {
    const r = await fn(req, await readParams(ctx));
    r.headers.set('cache-control', 'no-store');
    return r;
  });

/** Rota autenticada que abre as próprias transações. */
export const sessionRoute = (fn: (session: Session, req: NextRequest, params: Record<string, string>) => Promise<unknown>) =>
  handler(async (req, ctx) => {
    const session = await readSession(req.cookies.get(COOKIE)?.value);
    if (!session) throw new AppError(401, 'Entre para continuar.');
    const params = await readParams(ctx);
    const result = await fn(session, req, params);
    return result instanceof Response ? result : Response.json(result ?? { ok: true });
  });

/** Rota autenticada: roda inteira dentro do contexto do cliente. */
export const route = (fn: (tx: Tx, req: NextRequest, params: Record<string, string>) => Promise<unknown>) =>
  sessionRoute((session, req, params) => withTenant(session, (tx) => fn(tx, req, params)));
