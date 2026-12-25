export async function api<T = unknown>(url: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch(url, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new Error('Sem conexão com o servidor. Confira sua internet e tente de novo.');
  }
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && location.pathname !== '/entrar') location.assign('/entrar');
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

export async function sendFile(file: File, parentId: string | null, onProgress: (ratio: number) => void) {
  const plan = await api<Plan>('/api/uploads', 'POST', {
    parentId, name: file.name, size: file.size, mime: file.type || 'application/octet-stream', lastModified: file.lastModified,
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
  await api(`/api/uploads/${plan.id}/complete`, 'POST');
}

export const formatSize = (n: number) => {
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < 3) { n /= 1024; i++; }
  return `${n.toLocaleString('pt-BR', { maximumFractionDigits: i ? 1 : 0 })} ${units[i]}`;
};
export const formatDate = (s: string) => new Date(s).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
