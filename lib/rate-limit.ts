// Em memória: vale para uma instância da aplicação, que é o desenho do piloto.
const RULES: { method?: string; path: string; max: number; seconds: number }[] = [
  { method: 'POST', path: '/api/session', max: 20, seconds: 600 },
  { method: 'POST', path: '/api/signup', max: 20, seconds: 600 },
  { method: 'POST', path: '/api/share/', max: 30, seconds: 600 },
  { path: '/api/share/', max: 600, seconds: 60 },
  { path: '/api/portal/', max: 600, seconds: 60 },
];
const hits = new Map<string, { count: number; until: number }>();

/** O IP vem do proxy, que descarta qualquer valor mandado pelo navegador. Sem proxy não há limite. */
export function overLimit(req: { method: string; url: string; headers: Headers }, now = Date.now()) {
  const ip = req.headers.get('x-real-ip');
  const path = new URL(req.url).pathname;
  const rule = RULES.find((r) => path.startsWith(r.path) && (!r.method || r.method === req.method));
  if (!ip || !rule) return false;
  if (hits.size > 10_000) for (const [k, h] of hits) if (h.until <= now) hits.delete(k);
  const key = `${rule.method ?? ''} ${rule.path} ${ip}`;
  const hit = hits.get(key);
  if (!hit || hit.until <= now) {
    hits.set(key, { count: 1, until: now + rule.seconds * 1000 });
    return false;
  }
  return ++hit.count > rule.max;
}
