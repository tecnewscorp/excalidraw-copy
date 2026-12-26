// Abre uma organização sem limites: npm run org:create -- "Organização" pessoa@email.com "Nome da pessoa"
import pg from 'pg';
import { signedUrl } from '../lib/signed-link.ts';

const [org, email, name] = process.argv.slice(2).map((a) => a.trim());
if (!org || !name || !email?.includes('@')) {
  console.error('Uso: npm run org:create -- "Organização" pessoa@email.com "Nome da pessoa"');
  process.exit(1);
}
const db = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
await db.connect();
const { rows } = await db.query(`
  with o as (insert into organizations (name) values ($1) returning id),
  i as (insert into invites (org_id, email, name, role) select id, lower($2), $3, 'owner' from o returning id, org_id),
  e as (insert into emails (org_id, invite_id, kind) select org_id, id, 'team' from i)
  select id from i`, [org, email, name]);
await db.end();
console.log(`Organização criada. O convite segue por email e vale 7 dias:\n${signedUrl('invite', rows[0].id)}`);
