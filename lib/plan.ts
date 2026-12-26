import { AppError, conflict } from './errors.ts';
import type { Query } from './pgtypes.ts';

const GB = 1024 ** 3;

/** Preços e limites, todos aqui. São hipóteses para testar no piloto. Valores em centavos por mês. */
export const PLANS = {
  free: { name: 'Grátis', price: 0, space: 2 * GB, emailsPerDay: 50, questions: 5, sharePassword: false, monthlyRequests: false },
  pro: { name: 'Completo', price: 5900, space: 100 * GB, emailsPerDay: 500, questions: 200, sharePassword: true, monthlyRequests: true },
};
/** Espaço extra, só no plano pago. */
export const PACK = { space: 100 * GB, price: 2900, max: 20 };
export const FREE = PLANS.free;

export type PlanId = keyof typeof PLANS | 'pilot';
type Feature = 'sharePassword' | 'monthlyRequests';
const FEATURE: Record<Feature, string> = { sharePassword: 'Links com senha', monthlyRequests: 'Pedidos automáticos todo mês' };

export const signupOpen = () => process.env.SIGNUP !== 'closed';
/** Sem provedor de pagamento, só a simulação local pode assinar. O servidor nunca recebe esta variável. */
export const billingOpen = () => process.env.BILLING === 'simulated';

export const monthly = (packs: number) => PLANS.pro.price + packs * PACK.price;
/** Pacote contratado no meio do mês paga só os dias que faltam. */
export const partial = (packs: number, daysLeft: number, days: number) => Math.round((packs * PACK.price * daysLeft) / days);

/** Contas pilot, criadas à mão, só têm limite de perguntas à IA: para o resto devolve null. */
const rulesOf = async (q: Query, orgId: string) => {
  const { rows: [o] } = await q<{ plan: PlanId; packs: number }>('select plan, packs from organizations where id = $1', [orgId]);
  if (!o || o.plan === 'pilot') return null;
  return { ...PLANS[o.plan], space: PLANS[o.plan].space + o.packs * PACK.space };
};
const used = async (q: Query) => Number((await q<{ used: number }>('select org_used() as used', [])).rows[0]!.used);

export async function spaceOf(q: Query, orgId: string) {
  const rules = await rulesOf(q, orgId);
  return rules && { used: await used(q), limit: rules.space };
}

export async function hasFeature(q: Query, orgId: string, feature: Feature) {
  const rules = await rulesOf(q, orgId);
  return !rules || rules[feature];
}

export async function requireFeature(q: Query, orgId: string, feature: Feature) {
  if (!(await hasFeature(q, orgId, feature))) throw new AppError(402, `${FEATURE[feature]} fazem parte do plano ${PLANS.pro.name}.`);
}

/** Perguntas à IA no mês, contado no horário de Brasília. Cada uma tem custo, então nem a conta pilot fica sem limite. */
export async function questionsOf(q: Query, orgId: string) {
  const { rows: [r] } = await q<{ used: number }>(`select count(*) as used from questions where org_id = $1 and status <> 'failed'
    and created_at >= date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo'`, [orgId]);
  return { used: Number(r!.used), limit: (await rulesOf(q, orgId) ?? PLANS.pro).questions };
}

/** Chamado antes de abrir um envio novo. A trava impede que dois envios simultâneos usem o mesmo espaço. */
export async function requireSpace(q: Query, orgId: string, size: number, external: boolean) {
  const rules = await rulesOf(q, orgId);
  if (!rules) return;
  await q("select pg_advisory_xact_lock(hashtextextended('space:' || $1, 0))", [orgId]);
  if (await used(q) + size <= rules.space) return;
  throw new AppError(413, external
    ? 'Quem pediu está sem espaço para receber este arquivo. Avise a pessoa.'
    : `Não há espaço para este arquivo: a conta tem ${rules.space / GB} GB. Para liberar espaço, exclua versões antigas ou esvazie a lixeira. Quem administra também pode aumentar o espaço em Plano.`);
}

/** Evita que uma conta use convites e pedidos para disparar emails em massa. */
export async function requireEmails(q: Query, orgId: string) {
  const rules = await rulesOf(q, orgId);
  if (!rules) return;
  const { rows } = await q<{ n: number }>("select count(*) as n from emails where org_id = $1 and created_at > now() - interval '1 day'", [orgId]);
  if (Number(rows[0]!.n) >= rules.emailsPerDay) throw conflict(`O plano ${rules.name} envia até ${rules.emailsPerDay} emails por dia. Tente de novo amanhã.`);
}
