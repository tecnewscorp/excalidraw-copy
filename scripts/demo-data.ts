// Pastas, arquivos, contato e pedido de exemplo. Só preenche uma organização vazia.
import pg from 'pg';
import { pool, withTenant, type Session } from '../lib/db.ts';
import { createFolder } from '../lib/nodes.ts';
import { createClient, createRequest } from '../lib/requests.ts';
import { beginUpload, completeUpload } from '../lib/uploads.ts';

delete process.env.STORAGE_VIA_APP; // aqui o envio vai direto ao storage
const db = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
await db.connect();
const { rows: [me] } = await db.query(`select u.id as "userId", m.org_id as "orgId", exists (select from nodes n where n.org_id = m.org_id) as used
  from users u join memberships m on m.user_id = u.id where u.email = 'ana@exemplo.com' limit 1`);
await db.end();

if (me && !me.used) {
  const session: Session = { userId: me.userId, orgId: me.orgId };
  const put = async (parentId: string | null, name: string, text: string) => {
    const body = Buffer.from(text);
    const plan = await withTenant(session, (tx) => beginUpload(tx, { parentId, name, size: body.length, mime: 'text/plain', lastModified: Date.now() }));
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
  await put(null, 'Leia primeiro.txt', 'Arraste arquivos para cá, crie pastas e abra a ficha para ver versões e permissões.\n');
  const today = new Date().toISOString().slice(0, 10);
  const due = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
  await withTenant(session, async (tx) => {
    const id = await createClient(tx, 'Estúdio Lume', { taxId: '', contactName: 'Marina Costa', contactEmail: 'marina@exemplo.com' });
    await createRequest(tx, id, { title: 'Início de projeto', period: today.slice(0, 7), due, items: ['Contrato assinado', 'Logotipo', 'Materiais de referência'] });
  });
}
await pool.end();
