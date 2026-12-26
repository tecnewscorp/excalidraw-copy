import { cpSync, existsSync, readFileSync } from 'node:fs';
import type { NextConfig } from 'next';

// O leitor de PDF busca worker, fontes e decodificadores por URL. A pasta leva a versão, então atualizar a biblioteca copia de novo.
const pdfjs = 'node_modules/pdfjs-dist';
const assets = `public/pdfjs/${JSON.parse(readFileSync(`${pdfjs}/package.json`, 'utf8')).version}`;
if (!existsSync(assets)) {
  for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) cpSync(`${pdfjs}/${dir}`, `${assets}/${dir}`, { recursive: true });
  cpSync(`${pdfjs}/legacy/build/pdf.worker.min.mjs`, `${assets}/pdf.worker.min.mjs`);
}

const config: NextConfig = {
  poweredByHeader: false,
  headers: async () => [{
    source: '/:path*',
    headers: [
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'same-origin' },
    ],
  }],
};
export default config;
