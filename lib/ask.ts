import { aiMode, askAi, type Answer, type Usage } from './ai.ts';
import { record, withTenant, type Session, type Tx } from './db.ts';
import { AppError, conflict, forbidden } from './errors.ts';
import { questionsOf } from './plan.ts';
import { canAsk, previewOf } from './preview.ts';
import { readObject } from './storage.ts';
import { openVersion } from './uploads.ts';

const isEnabled = async (tx: Tx) => (await tx.q('select ai_enabled from organizations')).rows[0].ai_enabled as boolean;

export async function aiState(tx: Tx) {
  return { mode: aiMode(), enabled: await isEnabled(tx), canChange: tx.role !== 'member', ...await questionsOf(tx.q, tx.session.orgId) };
}

export async function setAiEnabled(tx: Tx, enabled: boolean) {
  if (tx.role === 'member') throw forbidden();
  const { rowCount } = await tx.q('update organizations set ai_enabled = $1 where ai_enabled <> $1', [enabled]);
  if (rowCount) await record(tx, enabled ? 'ai.enabled' : 'ai.disabled', null);
}

/** Confere acesso, antivírus e limite, e já ocupa uma pergunta: cliques simultâneos não passam do limite. */
async function reserve(tx: Tx, nodeId: string, version: number | undefined, confirmed: boolean) {
  if (aiMode() === 'off') throw new AppError(503, 'As perguntas à IA ainda não estão disponíveis.');
  const v = await openVersion(tx, nodeId, version, confirmed);
  if (!await isEnabled(tx)) throw new AppError(403, 'Quem administra a conta desligou a IA.');
  if (!canAsk(v.name, v.size)) throw new AppError(415, 'A IA lê PDFs de até 20 MB e arquivos de texto de até 1 MB.');
  await tx.q("select pg_advisory_xact_lock(hashtextextended('ask:' || $1, 0))", [tx.session.orgId]);
  const { used, limit } = await questionsOf(tx.q, tx.session.orgId);
  if (used >= limit) throw conflict(`A conta já usou as ${limit} perguntas deste mês. O limite renova no dia 1º.`);
  const { rows: [q] } = await tx.q('insert into questions (org_id, user_id, node_id) values ($1, $2, $3) returning id', [tx.session.orgId, tx.session.userId, nodeId]);
  await record(tx, 'file.asked', nodeId, v.event);
  return { ...v, id: q.id as string };
}

const settle = (session: Session, id: string, status: 'done' | 'failed', u?: Usage) => withTenant(session, (tx) => tx.q(
  `update questions set status = $2, model = $3, input_tokens = $4, cache_write_tokens = $5, cache_read_tokens = $6, output_tokens = $7 where id = $1`,
  [id, status, u?.model ?? null, u?.input ?? 0, u?.cacheWrite ?? 0, u?.cacheRead ?? 0, u?.output ?? 0]));

/** A leitura pela IA leva segundos: fica fora de transação para não prender conexões do banco. */
export async function ask(session: Session, nodeId: string, question: string, version?: number, confirmed = false): Promise<Answer> {
  const v = await withTenant(session, (tx) => reserve(tx, nodeId, version, confirmed));
  let reply;
  try {
    const body = Buffer.concat(await Array.fromAsync(await readObject(v.key)));
    reply = await askAi({ kind: previewOf(v.name, v.size)!.kind as 'pdf' | 'text', name: v.name, body }, question);
  } catch (e) {
    await settle(session, v.id, 'failed');
    throw e;
  }
  await settle(session, v.id, 'done', reply.usage);
  if (!reply.answer) throw new AppError(422, 'A IA não respondeu a esta pergunta. Tente perguntar de outra forma.');
  return reply.answer;
}
