// Pastas, arquivos, contato e pedido de exemplo. Só preenche uma organização vazia.
import { crc32, deflateSync } from 'node:zlib';
import pg from 'pg';
import { pool, withTenant, type Session } from '../lib/db.ts';
import { createFolder } from '../lib/nodes.ts';
import { createClient, createRequest } from '../lib/requests.ts';
import { beginUpload, completeUpload } from '../lib/uploads.ts';

/** PDF mínimo, uma página por título. */
function samplePdf(titles: string[]) {
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Count ${titles.length}/Kids[${titles.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}]>>`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica-Bold/Encoding/WinAnsiEncoding>>'];
  titles.forEach((title, i) => {
    const draw = `0.09 0.26 0.29 rg 0 380 842 215 re f 1 1 1 rg BT /F 44 Tf 60 460 Td (${title}) Tj ET`;
    objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 842 595]/Resources<</Font<</F 3 0 R>>>>/Contents ${5 + i * 2} 0 R>>`, `<</Length ${draw.length}>>stream\n${draw}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const offsets = objects.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj${o}endobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  return Buffer.from(`${out}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`, 'latin1');
}

/** PNG com cinco faixas de cor. */
function samplePng(width = 1200, height = 675) {
  const colors = [[23, 66, 74], [91, 42, 145], [207, 222, 221], [233, 239, 238], [20, 38, 42]];
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set(colors[Math.floor((x * colors.length) / width)]!, 1 + x * 3);
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]), size = Buffer.alloc(4), crc = Buffer.alloc(4);
    size.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array(height).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}

delete process.env.STORAGE_VIA_APP; // aqui o envio vai direto ao storage
const db = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
await db.connect();
const { rows: [me] } = await db.query(`select u.id as "userId", m.org_id as "orgId", exists (select from nodes n where n.org_id = m.org_id) as used
  from users u join memberships m on m.user_id = u.id where u.email = 'ana@exemplo.com' limit 1`);
// A demonstração mostra o plano grátis e deixa assinar de mentira.
if (me) await db.query("update organizations set plan = 'free' where id = $1 and plan = 'pilot'", [me.orgId]);
await db.end();

if (me && !me.used) {
  const session: Session = { userId: me.userId, orgId: me.orgId };
  const put = async (parentId: string | null, name: string, content: string | Buffer, mime = 'text/plain') => {
    const body = Buffer.from(content);
    const plan = await withTenant(session, (tx) => beginUpload(tx, { parentId, name, size: body.length, mime, lastModified: Date.now() }));
    for (const p of plan.parts) {
      const r = await fetch(p.url, { method: 'PUT', body });
      if (!r.ok) throw new Error(`Storage recusou o arquivo de exemplo: ${r.status}`);
    }
    await withTenant(session, (tx) => completeUpload(tx, plan.id));
  };
  const folder = (name: string) => withTenant(session, (tx) => createFolder(tx, null, name));
  await put(await folder('Projetos'), 'Plano do projeto.txt', 'Objetivo, etapas e responsáveis.\n');
  await put(await folder('Contratos'), 'Modelo de contrato.txt', 'Modelo para revisar.\n');
  const marketing = await folder('Marketing');
  await put(marketing, 'Calendário.txt', 'Primeira versão.\n');
  await put(marketing, 'Calendário.txt', 'Segunda versão, revisada.\n');
  await put(marketing, 'Paleta.png', samplePng(), 'image/png');
  await put(marketing, 'Apresentação.pdf', samplePdf(['Apresentação do projeto', 'Próximos passos']), 'application/pdf');
  await put(null, 'Leia primeiro.txt', 'Arraste arquivos para cá, crie pastas e abra a ficha para ver versões e permissões.\n');
  const today = new Date().toISOString().slice(0, 10);
  const due = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
  await withTenant(session, async (tx) => {
    const id = await createClient(tx, 'Estúdio Lume', { taxId: '', contactName: 'Marina Costa', contactEmail: 'marina@exemplo.com' });
    await createRequest(tx, id, { title: 'Início de projeto', period: today.slice(0, 7), due, items: ['Contrato assinado', 'Logotipo', 'Materiais de referência'] });
  });
}
await pool.end();
