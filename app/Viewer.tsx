'use client';
import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { FileLink, type Scan } from './FileLink.tsx';
import { api } from './client.ts';
import { canAsk, previewOf } from '../lib/preview.ts';
import { Ask, type Ai } from './Ask.tsx';

export type Viewable = { id: string; name: string; size: number | null; scan: Scan | null; version?: number };

export const canPreview = (f: Pick<Viewable, 'name' | 'size' | 'scan'>) => (f.scan === 'clean' || f.scan === 'unscanned') && previewOf(f.name, f.size) !== null;

const FAILED = 'Não consegui mostrar este arquivo. Baixe para abrir.';

/** Mostra o conteúdo dentro da página. O arquivo em si nunca é aberto como documento pelo navegador. */
export function Viewer({ file, base = '/api/nodes', onClose }: { file: Viewable; base?: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirmed, setConfirmed] = useState(file.scan === 'clean');
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [ai, setAi] = useState<Ai | null>(null);
  const [asking, setAsking] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const kind = previewOf(file.name, file.size)?.kind;
  // Só a equipe pergunta: quem abre por link não gasta o limite da conta.
  const askable = base === '/api/nodes' && canAsk(file.name, file.size);
  const loadAi = () => { api<Ai>('/api/ai').then(setAi, () => setAi(null)); };

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => { if (askable) loadAi(); }, [askable]);
  const query = new URLSearchParams({ ...(file.scan === 'unscanned' && { confirm: '1' }), ...(file.version && { version: String(file.version) }) }).toString();
  useEffect(() => {
    if (!confirmed) return;
    let live = true;
    api<{ url: string }>(`${base}/${file.id}/preview?${query}`)
      .then((r) => { if (live) setUrl(r.url); }, (e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [confirmed, base, file.id, query]);
  const fail = (message = FAILED) => setError(message);

  return (
    <dialog ref={dialog} className={asking ? 'viewer asking' : 'viewer'} aria-label={file.name} onClose={onClose}>
      <header>
        <h2>{file.name}</h2>
        <div className="actions">
          {confirmed && ai?.enabled && ai.mode !== 'off' && <button aria-expanded={asking} onClick={() => setAsking(!asking)}>Perguntar</button>}
          <FileLink id={file.id} version={file.version} scan={file.scan!} base={base} className="button">Baixar</FileLink>
          <button onClick={() => dialog.current?.close()}>Fechar</button>
        </div>
      </header>
      <div className="stage" ref={stage} tabIndex={0} aria-label="Conteúdo do arquivo">
        {error ? <p role="alert" className="notice">{error}</p>
          : !confirmed ? <div className="notice">
              <p>O antivírus não verificou este arquivo. Abra só se confia em quem enviou.</p>
              <button className="primary" onClick={() => setConfirmed(true)}>Visualizar assim mesmo</button>
            </div>
          : !url ? <p className="notice" role="status">Abrindo</p>
          : kind === 'image' ? <img src={url} alt={file.name} onError={() => fail()} />
          : kind === 'pdf' ? <Pdf url={url} onFail={fail} />
          : <Text url={url} onFail={fail} />}
      </div>
      {asking && ai && <Ask url={`${base}/${file.id}/ask?${query}`} ai={ai} onUsed={loadAi}
        onPage={(n) => stage.current?.querySelectorAll('canvas')[n - 1]?.scrollIntoView({ block: 'start' })} />}
    </dialog>
  );
}

async function read(url: string, signal: AbortSignal) {
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error(`Storage respondeu ${r.status}`);
  return r.arrayBuffer();
}

function Text({ url, onFail }: { url: string; onFail: () => void }) {
  const [text, setText] = useState<string | null>(null);
  const failed = useRef(onFail);
  useEffect(() => {
    const stop = new AbortController();
    read(url, stop.signal).then((data) => {
      // Planilhas e sistemas antigos ainda exportam texto fora de UTF 8.
      try { setText(new TextDecoder('utf-8', { fatal: true }).decode(data)); } catch { setText(new TextDecoder('windows-1252').decode(data)); }
    }).catch(() => { if (!stop.signal.aborted) failed.current(); });
    return () => stop.abort();
  }, [url]);
  return text === null ? <p className="notice" role="status">Abrindo</p> : <pre>{text}</pre>;
}

function Pdf({ url, onFail }: { url: string; onFail: (message?: string) => void }) {
  const [doc, setDoc] = useState<{ pdf: PDFDocumentProxy; ratio: number } | null>(null);
  const failed = useRef(onFail);
  useEffect(() => {
    const stop = new AbortController();
    let close: (() => unknown) | undefined;
    (async () => {
      // A versão legada cobre celulares com navegador mais antigo.
      const [lib, data] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), read(url, stop.signal)]);
      if (stop.signal.aborted) return;
      const assets = `/pdfjs/${lib.version}/`;
      lib.GlobalWorkerOptions.workerSrc = `${assets}pdf.worker.min.mjs`;
      const task = lib.getDocument({
        data, cMapUrl: `${assets}cmaps/`, cMapPacked: true, standardFontDataUrl: `${assets}standard_fonts/`, wasmUrl: `${assets}wasm/`, iccUrl: `${assets}iccs/`,
      });
      close = () => task.destroy();
      const pdf = await task.promise;
      const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
      if (!stop.signal.aborted) setDoc({ pdf, ratio: first.width / first.height });
    })().catch((e: Error) => {
      if (stop.signal.aborted) return;
      console.error(e);
      failed.current(e.name === 'PasswordException' ? 'Este PDF tem senha própria. Baixe para abrir.' : undefined);
    });
    return () => { stop.abort(); void close?.(); };
  }, [url]);
  if (!doc) return <p className="notice" role="status">Abrindo</p>;
  return <>{Array.from({ length: doc.pdf.numPages }, (_, i) => <Page key={i} pdf={doc.pdf} number={i + 1} ratio={doc.ratio} />)}</>;
}

/** Desenha só as páginas perto da tela e libera as outras: PDFs longos cabem na memória do celular. */
function Page({ pdf, number, ratio: guess }: { pdf: PDFDocumentProxy; number: number; ratio: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ratio, setRatio] = useState(guess);
  useEffect(() => {
    const el = canvas.current!;
    let task: { cancel: () => void } | undefined;
    let turn = 0;
    const clear = () => { turn++; task?.cancel(); task = undefined; el.width = el.height = 0; };
    const draw = async () => {
      const mine = ++turn;
      const page = await pdf.getPage(number);
      if (mine !== turn) return;
      const natural = page.getViewport({ scale: 1 });
      setRatio(natural.width / natural.height);
      const scale = (el.clientWidth / natural.width) * Math.min(devicePixelRatio, 2);
      const viewport = page.getViewport({ scale });
      el.width = Math.floor(viewport.width); el.height = Math.floor(viewport.height);
      const render = page.render({ canvas: el, viewport });
      task = render;
      await render.promise;
    };
    const seen = new IntersectionObserver(([e]) => {
      if (!e!.isIntersecting) clear();
      else draw().catch((err: Error) => { if (err.name !== 'RenderingCancelledException') console.error(err); });
    }, { root: el.closest('.stage'), rootMargin: '100% 0px' });
    seen.observe(el);
    return () => { seen.disconnect(); clear(); };
  }, [pdf, number]);
  return <canvas ref={canvas} role="img" aria-label={`Página ${number} de ${pdf.numPages}`} style={{ aspectRatio: ratio }} />;
}
