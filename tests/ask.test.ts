import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { MAX_TOKENS } from '../lib/ai.ts';
import { aiState, ask, setAiEnabled } from '../lib/ask.ts';
import { PLANS } from '../lib/plan.ts';
import { admin, as, inspectAll, newOrg, upload } from './helpers.ts';

const status = (s: number, message = '') => expect.objectContaining({ status: s, message: expect.stringContaining(message) });
const CONTRACT = Buffer.from('Contrato de aluguel\nA multa por rescisão é de três aluguéis.\nO prazo de aviso é de 30 dias.');
const rows = async (orgId: string) => (await admin.query('select * from questions where org_id = $1 order by created_at', [orgId])).rows;

/** Imita a API da Anthropic: guarda o que recebeu e responde o que o teste mandar. */
let api: Server, calls: { path: string; key: unknown; body: any }[] = [], tokens = 1000;
type Fake = { status?: number; type?: string; blocks?: { text: string; citations?: object[] }[]; stop?: string };
let next: Fake = {};
beforeAll(async () => {
  api = createServer(async (req, res) => {
    const body = JSON.parse(Buffer.concat(await Array.fromAsync(req)).toString());
    calls.push({ path: req.url!.split('?')[0]!, key: req.headers.authorization ?? req.headers['x-api-key'], body });
    const json = (code: number, data: object) => { res.writeHead(code, { 'content-type': 'application/json', 'x-should-retry': 'false' }).end(JSON.stringify(data)); };
    if (next.status) return json(next.status, { type: 'error', error: { type: next.type, message: 'x' } });
    if (req.url!.includes('count_tokens')) return json(200, { input_tokens: tokens });
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    send('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'modelo-teste', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 20, cache_creation_input_tokens: 900, cache_read_input_tokens: 0, output_tokens: 1 } } });
    send('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } });
    send('content_block_stop', { index: 0 });
    next.blocks?.forEach((b, i) => {
      const index = i + 1;
      send('content_block_start', { index, content_block: { type: 'text', text: '', citations: [] } });
      for (const citation of b.citations ?? []) send('content_block_delta', { index, delta: { type: 'citations_delta', citation } });
      send('content_block_delta', { index, delta: { type: 'text_delta', text: b.text } });
      send('content_block_stop', { index });
    });
    send('message_delta', { delta: { stop_reason: next.stop ?? 'end_turn', stop_sequence: null }, usage: { output_tokens: 42 } });
    send('message_stop', {});
    res.end();
  });
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
});
afterAll(() => { api.close(); });
beforeEach(() => { vi.stubEnv('ANTHROPIC_BASE_URL', `http://127.0.0.1:${(api.address() as AddressInfo).port}`); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); calls = []; tokens = 1000; next = {}; });
const real = () => { vi.stubEnv('AI', 'on'); vi.stubEnv('AI_MODEL', 'modelo-teste'); vi.stubEnv('ANTHROPIC_API_KEY', 'chave-teste'); };

async function withFile(name = 'contrato.txt', body = CONTRACT, plan = 'free') {
  const o = await newOrg();
  await admin.query('update organizations set plan = $2 where id = $1', [o.orgId, plan]);
  const { nodeId } = await upload(o.owner, null, name, body);
  await inspectAll();
  return { ...o, id: nodeId as string };
}

test('simulado responde com o trecho, conta a pergunta e registra no histórico sem guardar o texto', async () => {
  const o = await withFile();
  const a = await ask(o.owner, o.id, 'Qual é a multa por rescisão?');
  expect(a.parts[0]!.sources[0]!.text).toBe('A multa por rescisão é de três aluguéis.');
  expect(await as(o.owner, aiState)).toMatchObject({ mode: 'simulated', enabled: true, used: 1, limit: PLANS.free.questions });
  expect(await rows(o.orgId)).toMatchObject([{ status: 'done', model: 'simulated', node_id: o.id }]);
  const { rows: events } = await admin.query("select data from events where node_id = $1 and type = 'file.asked'", [o.id]);
  expect(events).toEqual([{ data: { version: 1 } }]);
  expect(calls).toEqual([]);
});

test('só pergunta quem pode ver o arquivo', async () => {
  const o = await withFile(), other = await newOrg();
  for (const s of [o.member, other.owner]) await expect(ask(s, o.id, 'Oi?')).rejects.toEqual(status(404));
  await admin.query("insert into grants (org_id, node_id, user_id, level) values ($1, $2, $3, 1)", [o.orgId, o.id, o.member.userId]);
  await ask(o.member, o.id, 'Qual o prazo de aviso?');
  expect((await as(other.owner, aiState)).used).toBe(0);
});

test('antivírus vale também para a IA', async () => {
  const o = await newOrg();
  const send = async (name: string, body: string) => (await upload(o.owner, null, name, Buffer.from(body))).nodeId as string;
  const bad = await send('ruim.txt', 'MALWARE'), pending = await inspectAll().then(() => send('novo.txt', 'novo'));
  await expect(ask(o.owner, bad, 'Oi?')).rejects.toEqual(status(403));
  await expect(ask(o.owner, pending, 'Oi?')).rejects.toEqual(status(409));
  await admin.query("update versions set scan = 'unscanned' where node_id = $1", [pending]);
  await expect(ask(o.owner, pending, 'Oi?')).rejects.toEqual(status(409));
  await ask(o.owner, pending, 'Oi?', undefined, true);
});

test('o limite mensal segura perguntas simultâneas e renova no mês seguinte', async () => {
  const o = await withFile();
  const r = await Promise.allSettled(Array.from({ length: PLANS.free.questions + 3 }, () => ask(o.owner, o.id, 'Qual a multa?')));
  expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(PLANS.free.questions);
  await expect(ask(o.owner, o.id, 'Mais uma?')).rejects.toEqual(status(409, 'dia 1º'));
  await admin.query("update questions set created_at = created_at - interval '32 days' where org_id = $1", [o.orgId]);
  await ask(o.owner, o.id, 'Qual a multa?');
  for (const plan of ['pro', 'pilot']) {
    await admin.query('update organizations set plan = $2 where id = $1', [o.orgId, plan]);
    expect((await as(o.owner, aiState)).limit).toBe(PLANS.pro.questions);
  }
});

test('quem administra desliga a IA para todos; sem configuração ela não existe', async () => {
  const o = await withFile();
  await expect(as(o.member, setAiEnabled, false)).rejects.toEqual(status(403));
  await as(await o.join('admin'), setAiEnabled, false);
  await expect(ask(o.owner, o.id, 'Oi?')).rejects.toEqual(status(403, 'desligou'));
  await as(o.owner, setAiEnabled, true);
  vi.stubEnv('AI', '');
  await expect(ask(o.owner, o.id, 'Oi?')).rejects.toEqual(status(503));
  vi.stubEnv('AI', 'on'); vi.stubEnv('ANTHROPIC_API_KEY', ''); vi.stubEnv('AI_MODEL', 'x');
  expect((await as(o.owner, aiState)).mode).toBe('off');
});

test('formatos que a IA não lê são recusados sem gastar pergunta', async () => {
  const o = await withFile('foto.png');
  await expect(ask(o.owner, o.id, 'Oi?')).rejects.toEqual(status(415));
  expect(await rows(o.orgId)).toEqual([]);
});

test('PDF vai inteiro com citações ligadas, e a página final exclusiva vira inclusiva', async () => {
  real();
  const pdf = Buffer.from('%PDF-1.4 conteudo'), o = await withFile('Contrato.pdf', pdf);
  const page = (start: number, end: number) => ({ type: 'page_location', cited_text: `trecho ${start}`, document_index: 0, document_title: null, file_id: null, start_page_number: start, end_page_number: end });
  next = { blocks: [{ text: 'A multa é de três aluguéis', citations: [page(7, 8), page(2, 4)] }, { text: '.' }] };
  expect(await ask(o.owner, o.id, 'Qual a multa?')).toEqual({ cut: false, parts: [
    { text: 'A multa é de três aluguéis', sources: [{ text: 'trecho 7', page: 7, lastPage: 7 }, { text: 'trecho 2', page: 2, lastPage: 3 }] }, { text: '.', sources: [] }] });
  expect(calls.map((c) => c.path)).toEqual(['/v1/messages/count_tokens', '/v1/messages']);
  const [document, question] = calls[1]!.body.messages[0].content;
  expect(calls[1]).toMatchObject({ key: expect.stringContaining('chave-teste'), body: { model: 'modelo-teste', stream: true } });
  expect(document).toMatchObject({ type: 'document', citations: { enabled: true }, cache_control: { type: 'ephemeral' }, source: { type: 'base64', media_type: 'application/pdf', data: pdf.toString('base64') } });
  expect(question).toEqual({ type: 'text', text: 'Qual a multa?' });
  expect(await rows(o.orgId)).toMatchObject([{ status: 'done', model: 'modelo-teste', input_tokens: 20, cache_write_tokens: 900, output_tokens: 42 }]);
});

test('texto antigo fora de UTF 8 chega legível à IA', async () => {
  real();
  const o = await withFile('antigo.csv', Buffer.from('Endereço;São José', 'latin1'));
  next = { blocks: [{ text: 'São José', citations: [{ type: 'char_location', cited_text: 'São José', document_index: 0, document_title: null, file_id: null, start_char_index: 9, end_char_index: 17 }] }], stop: 'max_tokens' };
  expect(await ask(o.owner, o.id, 'Qual cidade?')).toEqual({ cut: true, parts: [{ text: 'São José', sources: [{ text: 'São José', page: null, lastPage: null }] }] });
  expect(calls[1]!.body.messages[0].content[0].source).toEqual({ type: 'text', media_type: 'text/plain', data: 'Endereço;São José' });
});

test('falha da IA e documento longo não gastam pergunta; recusa gasta, porque é cobrada', async () => {
  real();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const o = await withFile(), go = () => ask(o.owner, o.id, 'Qual a multa?');
  const used = async () => (await as(o.owner, aiState)).used;
  for (const [code, type, ours] of [[400, 'invalid_request_error', 400], [401, 'authentication_error', 503], [429, 'rate_limit_error', 503], [529, 'overloaded_error', 503]] as const) {
    next = { status: code, type };
    await expect(go()).rejects.toEqual(status(ours));
  }
  next = {}; tokens = MAX_TOKENS + 1; calls = [];
  await expect(go()).rejects.toEqual(status(400, 'longo demais'));
  expect(calls).toHaveLength(1); // só contou, não perguntou
  expect(await used()).toBe(0);
  tokens = 1000; next = { stop: 'refusal' };
  await expect(go()).rejects.toEqual(status(422));
  expect(await used()).toBe(1);
});
