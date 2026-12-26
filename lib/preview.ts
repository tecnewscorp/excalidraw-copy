const MB = 1024 * 1024;
const IMAGE = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp' };
const TEXT = ['txt', 'md', 'csv', 'log', 'json', 'xml'];

export type Preview = { kind: 'image' | 'pdf' | 'text'; type: string };

/** O tipo sai da extensão e desta lista, nunca do que o remetente declarou. HTML e SVG ficam de fora: só baixam. */
export function previewOf(name: string, size: number | null): Preview | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  if (size === null || size === 0) return null;
  if (Object.hasOwn(IMAGE, ext)) return size <= 30 * MB ? { kind: 'image', type: IMAGE[ext as keyof typeof IMAGE] } : null;
  if (ext === 'pdf') return size <= 50 * MB ? { kind: 'pdf', type: 'application/pdf' } : null;
  if (TEXT.includes(ext)) return size <= MB ? { kind: 'text', type: 'text/plain' } : null;
  return null;
}

/** O que a IA consegue ler. */
export function canAsk(name: string, size: number | null) {
  const kind = previewOf(name, size)?.kind;
  return kind === 'text' || (kind === 'pdf' && size! <= 20 * MB);
}
