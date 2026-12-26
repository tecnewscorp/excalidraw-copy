// Compara modelos de IA em perguntas com gabarito. Chama a API de verdade e gasta créditos.
// Uso: npm run ai:check -- MODELO:ENTRADA:SAIDA:CACHE [outro modelo]
// Os preços são em dólares por milhão de tokens. Não precisa de banco, Docker nem .env.
import { readFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { askAi, type Doc, type Reply } from '../lib/ai.ts';

type Case = { ask: string; expect: RegExp[]; page?: number };
const ABSENT = /\bnão\b/i; // conferência fraca de propósito: leia estas respostas no relatório
const DOCS: Record<string, Case[]> = {
  'contrato.pdf': [
    { ask: 'Quem é a locatária?', expect: [/girassol/i], page: 1 },
    { ask: 'Qual é o endereço do imóvel?', expect: [/acácias/i, /128/], page: 1 },
    { ask: 'Qual é o prazo da locação?', expect: [/30 meses/i], page: 2 },
    { ask: 'Quando a locação termina?', expect: [/31 de agosto de 2028|31\/0?8\/2028/i], page: 2 },
    { ask: 'Qual é o valor do aluguel em agosto de 2026?', expect: [/4\.?850/], page: 6 },
    { ask: 'Em agosto de 2026, em que dia vence o aluguel?', expect: [/\b10\b/], page: 6 },
    { ask: 'Qual índice reajusta o aluguel?', expect: [/IPCA/], page: 3 },
    { ask: 'Quem paga o IPTU?', expect: [/locadora|vale claro/i], page: 3 },
    { ask: 'O que acontece se o aluguel atrasar?', expect: [/10\s?%/, /1\s?%/], page: 4 },
    { ask: 'Qual é a multa para sair antes do prazo?', expect: [/(três|3) aluguéis/i, /proporciona/i], page: 4 },
    { ask: 'Com quantos dias de antecedência é preciso avisar a saída?', expect: [/60/], page: 4 },
    { ask: 'Qual é o valor da caução e quando ela volta?', expect: [/9\.?200/, /30 dias/i], page: 5 },
    { ask: 'O contrato permite animais no imóvel?', expect: [ABSENT] },
    { ask: 'Qual é o CPF do fiador?', expect: [ABSENT] },
  ],
  'recibo-escaneado.pdf': [
    { ask: 'Qual é o número do recibo?', expect: [/2047/] },
    { ask: 'Qual foi o total pago?', expect: [/1\.?275,50/] },
  ],
  'extrato.txt': [
    { ask: 'Existe mensalidade em aberto?', expect: [/março/i, /maio/i] },
    { ask: 'Quanto está em aberto no total?', expect: [/1\.?930/] },
    { ask: 'Quando a mensalidade de abril foi paga?', expect: [/10\/0?4\/2026|10 de abril/i] },
    { ask: 'Qual é a multa por atraso das mensalidades?', expect: [ABSENT] },
  ],
};

const models = process.argv.slice(2).map((arg) => {
  const [id, ...prices] = arg.split(':');
  const [input, output, cache] = prices.map(Number);
  if (!id || prices.length !== 3 || ![input, output, cache].every((n) => n! >= 0)) throw new Error(`Informe MODELO:ENTRADA:SAIDA:CACHE. Recebido: ${arg}`);
  return { id, input: input!, output: output!, cache: cache! };
});
if (!models.length) throw new Error('Informe ao menos um modelo, no formato MODELO:ENTRADA:SAIDA:CACHE.');

/** Lê a chave sem mostrar na tela. Ela fica só na memória deste processo. */
async function readKey() {
  if (!process.stdin.isTTY) throw new Error('Rode em um terminal: a chave é pedida na hora.');
  process.stdout.write('Cole a chave da API da Anthropic e tecle Enter (nada aparece na tela): ');
  const rl = createInterface({ input: process.stdin, output: new Writable({ write: (_c, _e, done) => done() }), terminal: true });
  rl.on('SIGINT', () => process.exit(130));
  const key = await new Promise<string>((r) => rl.question('', r));
  rl.close();
  process.stdout.write('\n');
  if (!key.trim()) throw new Error('Nenhuma chave informada.');
  return key.trim();
}
process.env.ANTHROPIC_API_KEY ||= await readKey();
process.env.AI = 'on';

async function askWithPatience(doc: Doc, question: string): Promise<Reply> {
  for (let attempt = 1; ; attempt++) {
    try { return await askAi(doc, question); } catch (e) {
      if ((e as { status?: number }).status !== 503 || attempt === 3) throw e;
      await sleep(20_000); // contas novas têm limite baixo de pedidos por minuto
    }
  }
}

const report = ['# Comparação de modelos', '', 'Leia as respostas: o acerto automático só procura o valor esperado no texto.', ''];
const summary: Record<string, string | number>[] = [];
const total = Object.values(DOCS).flat().length;
for (const m of models) {
  process.env.AI_MODEL = m.id;
  let right = 0, paged = 0, cost = 0, seconds = 0, answered = 0;
  report.push(`## ${m.id}`, '');
  for (const [name, cases] of Object.entries(DOCS)) {
    const doc: Doc = { name, kind: name.endsWith('.pdf') ? 'pdf' : 'text', body: await readFile(new URL(`./ai-check/${name}`, import.meta.url)) };
    for (const c of cases) {
      const start = performance.now();
      let reply: Reply;
      try { reply = await askWithPatience(doc, c.ask); } catch (e) {
        report.push(`### FALHOU: ${c.ask}`, '', (e as Error).message, '');
        process.stdout.write('x');
        if (!answered) throw new Error(`O modelo ${m.id} não respondeu à primeira pergunta. Confira a chave, o crédito da conta e o nome do modelo.`);
        continue;
      }
      seconds += (performance.now() - start) / 1000; answered++;
      const u = reply.usage;
      cost += (u.input * m.input + u.cacheWrite * m.input * 1.25 + u.cacheRead * m.cache + u.output * m.output) / 1e6;
      const text = reply.answer?.parts.map((p) => p.text).join('') ?? '(a IA recusou)';
      const sources = reply.answer?.parts.flatMap((p) => p.sources) ?? [];
      const good = c.expect.every((r) => r.test(text));
      const found = c.page !== undefined && sources.some((s) => s.page! <= c.page! && s.lastPage! >= c.page!);
      if (good) right++;
      if (found) paged++;
      const pages = [...new Set(sources.map((s) => s.page).filter(Boolean))].join(', ') || 'nenhuma';
      report.push(`### ${good ? 'Certo' : 'CONFERIR'}: ${c.ask}`, '', text, '', `Documento: ${name}. Páginas citadas: ${pages}${c.page ? `, esperada: ${c.page}${found ? '' : ' (NÃO CITADA)'}` : ''}. Trechos: ${sources.length}.`, '');
      process.stdout.write(good ? '.' : '?');
    }
  }
  process.stdout.write('\n');
  const pagesTotal = Object.values(DOCS).flat().filter((c) => c.page).length;
  summary.push({ modelo: m.id, acertos: `${right} de ${total}`, 'página certa': `${paged} de ${pagesTotal}`, 'custo total (US$)': cost.toFixed(4), 'segundos por resposta': answered ? (seconds / answered).toFixed(1) : '' });
}
const heads = Object.keys(summary[0]!);
report.splice(4, 0, `| ${heads.join(' | ')} |`, `|${heads.map(() => '---').join('|')}|`, ...summary.map((s) => `| ${heads.map((h) => s[h]).join(' | ')} |`), '');
await writeFile('comparacao-ia.md', report.join('\n'));
console.table(summary);
console.log('Respostas completas em comparacao-ia.md');
