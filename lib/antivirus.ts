import { once } from 'node:events';
import { connect } from 'node:net';

export type Verdict = { status: 'clean' | 'infected' | 'unscanned'; detail: string | null };
export type Scanner = { write: (chunk: Uint8Array) => Promise<void>; end: () => Promise<Verdict> };

// Precisa caber nos limites do clamd (StreamMaxLength, MaxFileSize, MaxScanSize).
export const SCAN_MAX_SIZE = 500 * 1024 ** 2;

const skip = (detail: string): Scanner => ({ write: async () => {}, end: async () => ({ status: 'unscanned', detail }) });

export function parseReply(reply: string): Verdict {
  const text = reply.replace(/\0/g, '').trim();
  if (text === 'stream: OK') return { status: 'clean', detail: null };
  const found = /^stream: (.+) FOUND$/.exec(text)?.[1];
  // Arquivo compactado que estoura os limites: o clamd não chegou a olhar tudo.
  if (found?.startsWith('Heuristics.Limits.Exceeded')) return { status: 'unscanned', detail: found };
  if (found) return { status: 'infected', detail: found };
  throw new Error(`Resposta inesperada do antivírus: ${text.slice(0, 200) || 'vazia'}`);
}

/** Envia o conteúdo ao clamd aos poucos (INSTREAM), sem guardar o arquivo em disco ou memória. */
export function openScanner(size: number): Scanner {
  if (process.env.ANTIVIRUS === 'off') return skip('Antivírus desligado neste ambiente');
  if (process.env.ANTIVIRUS !== 'clamav') throw new Error('Defina ANTIVIRUS como clamav ou off.');
  if (size > SCAN_MAX_SIZE) return skip('Arquivo grande demais para verificar');

  const socket = connect(Number(process.env.CLAMAV_PORT || 3310), process.env.CLAMAV_HOST || 'localhost');
  let reply = '';
  socket.setTimeout(5 * 60_000, () => socket.destroy(new Error('Antivírus demorou demais')));
  socket.on('data', (d) => { reply += d; });
  const closed = new Promise<void>((resolve, reject) => { socket.on('close', () => resolve()); socket.on('error', reject); });
  closed.catch(() => {}); // o erro é tratado em write ou end
  socket.write('zINSTREAM\0');

  const send = async (data: Uint8Array) => {
    if (!socket.writable) await closed;
    else if (!socket.write(data)) await Promise.race([once(socket, 'drain'), closed]);
  };
  const length = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
  return {
    write: async (chunk) => { if (chunk.length) { await send(length(chunk.length)); await send(chunk); } },
    end: async () => { await send(length(0)); await closed; return parseReply(reply); },
  };
}
