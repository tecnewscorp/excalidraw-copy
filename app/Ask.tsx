'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Answer, Source } from '../lib/ai.ts';
import { api } from './client.ts';

export type Ai = { mode: 'off' | 'simulated' | 'on'; enabled: boolean; used: number; limit: number };
type Entry = { question: string; answer?: Answer; error?: string };

const pages = (s: Source) => (s.lastPage! > s.page! ? `Páginas ${s.page} a ${s.lastPage}` : `Página ${s.page}`);
const quote = (t: string) => { const s = t.replace(/\s+/g, ' ').trim(); return s.length > 320 ? `${s.slice(0, 320)}…` : s; };

export function Ask({ url, ai, onUsed, onPage }: { url: string; ai: Ai; onUsed: () => void; onPage: (page: number) => void }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [text, setText] = useState('');
  const log = useRef<HTMLDivElement>(null);
  const busy = entries.some((e) => !e.answer && !e.error);
  const left = Math.max(ai.limit - ai.used, 0);
  useEffect(() => { log.current?.lastElementChild?.scrollIntoView({ block: 'nearest' }); }, [entries]);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    const question = text.trim();
    if (!question || busy || !left) return;
    const done = (r: Partial<Entry>) => setEntries((all) => [...all.slice(0, -1), { question, ...r }]);
    setEntries((all) => [...all, { question }]);
    setText('');
    try {
      done({ answer: await api<Answer>(url, 'POST', { question }) });
    } catch (err) {
      done({ error: (err as Error).message });
      setText((t) => t || question);
    }
    onUsed();
  };

  return (
    <aside className="ask" aria-label="Perguntar ao documento">
      <div className="log" ref={log} aria-live="polite" tabIndex={0} aria-label="Perguntas e respostas">
        {!entries.length && <p>Pergunte algo que esteja neste documento, como um prazo, um valor ou uma multa. A resposta mostra o trecho de onde saiu.</p>}
        {entries.map((e, i) => (
          <article key={i}>
            <h3>{e.question}</h3>
            {e.answer ? <Reply answer={e.answer} onPage={onPage} /> : e.error ? <p className="error">{e.error}</p> : <p className="hint">Lendo o documento</p>}
          </article>
        ))}
      </div>
      <form onSubmit={submit}>
        <label htmlFor="question">Sua pergunta</label>
        <textarea id="question" rows={3} maxLength={1000} value={text} autoFocus disabled={!left} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } }} />
        <div className="send">
          <span className="hint">{left ? `${left.toLocaleString('pt-BR')} ${left === 1 ? 'pergunta restante' : 'perguntas restantes'} neste mês na conta` : 'A conta já usou as perguntas deste mês. O limite renova no dia 1º.'}</span>
          <button className="primary" disabled={!text.trim() || busy || !left}>Perguntar</button>
        </div>
        <p className="hint">{ai.mode === 'simulated'
          ? 'Respostas simuladas nesta versão: nada sai do sistema.'
          : 'Ao perguntar, o arquivo é enviado à Anthropic, que fornece a IA. Ela pode errar: confira o trecho.'} Cada pergunta é respondida sem lembrar das anteriores.</p>
      </form>
    </aside>
  );
}

function Reply({ answer, onPage }: { answer: Answer; onPage: (page: number) => void }) {
  const sources: Source[] = [];
  const mark = (s: Source) => {
    const at = sources.findIndex((x) => x.text === s.text && x.page === s.page);
    return at < 0 ? sources.push(s) : at + 1;
  };
  const text = answer.parts.map((p, i) => <span key={i}>{p.text}{p.sources.length > 0 && <sup>{[...new Set(p.sources.map(mark))].join(', ')}</sup>}</span>);
  return <>
    <p className="reply">{text}</p>
    {answer.cut && <p className="hint">A resposta passou do tamanho máximo e foi cortada. Pergunte algo mais específico.</p>}
    {sources.length
      ? <ol className="sources" aria-label="Trechos de origem">{sources.map((s, i) => <li key={i}>
          {s.page && <button className="link" onClick={() => onPage(s.page!)}>{pages(s)}</button>}<q>{quote(s.text)}</q></li>)}</ol>
      : <p className="warn">Sem trecho de origem. Confira no documento antes de usar. Isto é comum em documentos escaneados e quando a resposta não está no arquivo.</p>}
  </>;
}
