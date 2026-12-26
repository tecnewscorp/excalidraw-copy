export async function api<T = unknown>(url: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch(url, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new Error('Sem conexão com o servidor. Confira sua internet e tente de novo.');
  }
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && !url.startsWith('/api/portal/') && location.pathname !== '/entrar') location.assign('/entrar');
  if (!r.ok) throw new Error(data.error ?? 'Algo falhou. Tente novamente.');
  return data as T;
}

/** Envia uma parte direto ao storage, com novas tentativas para quedas de rede. */
async function putPart(url: string, blob: Blob, onProgress: (sent: number) => void) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await new Promise<void>((resolve, reject) => {
        const x = new XMLHttpRequest();
        x.open('PUT', url);
        x.upload.onprogress = (e) => onProgress(e.loaded);
        x.onload = () => (x.status < 300 ? resolve() : reject(new Error()));
        x.onerror = () => reject(new Error());
        x.send(blob);
      });
    } catch {
      onProgress(0);
      if (attempt === 4) throw new Error('A conexão caiu. Envie o mesmo arquivo de novo para continuar de onde parou.');
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

type Plan = { id: string; partSize: number; parts: { number: number; url: string }[] };

/** `begin` abre o envio e `base` é o prefixo onde ele é concluído. */
export async function sendFile(file: File, target: { begin: string; base: string; body?: object }, onProgress: (ratio: number) => void) {
  const plan = await api<Plan>(target.begin, 'POST', {
    ...target.body, name: file.name, size: file.size, mime: file.type || 'application/octet-stream', lastModified: file.lastModified,
  });
  const slice = (n: number) => file.slice((n - 1) * plan.partSize, n * plan.partSize);
  const already = file.size - plan.parts.reduce((s, p) => s + slice(p.number).size, 0);
  const sent = new Map<number, number>();
  const report = () => onProgress(file.size ? (already + [...sent.values()].reduce((a, b) => a + b, 0)) / file.size : 1);
  const queue = [...plan.parts];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let p = queue.shift(); p; p = queue.shift()) {
      const { number, url } = p;
      await putPart(url, slice(number), (n) => { sent.set(number, n); report(); });
    }
  }));
  await api(`${target.base}/${plan.id}/complete`, 'POST');
}

export const formatSize = (n: number) => {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < 4) { n /= 1024; i++; }
  return `${n.toLocaleString('pt-BR', { maximumFractionDigits: i ? 1 : 0 })} ${units[i]}`;
};
const plural = (n: number, one: string, many: string) => `${n.toLocaleString('pt-BR')} ${n === 1 ? one : many}`;
export type PurgeSummary = { files: number; folders: number; size: number; contacts: number; requests: number };
/** Pergunta antes de apagar, dizendo tudo que vai junto. */
export function confirmPurge(what: string, s: PurgeSummary) {
  const parts = [s.files && plural(s.files, 'arquivo', 'arquivos'), s.folders && plural(s.folders, 'pasta', 'pastas'),
    s.contacts && plural(s.contacts, 'contato', 'contatos'), s.requests && plural(s.requests, 'pedido', 'pedidos')].filter(Boolean) as string[];
  const list = new Intl.ListFormat('pt-BR').format(parts);
  return confirm(`${what}\n\nIsto apaga ${list}: ${formatSize(s.size)}, contando versões antigas.\n\nNão dá para desfazer.`);
}
export const formatDate = (s: string) => new Date(s).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
