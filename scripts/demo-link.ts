// Imprime um link de acesso da pessoa dona da demonstração, sem depender de email.
import pg from 'pg';
import { signedUrl } from '../lib/signed-link.ts';

const db = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
await db.connect();
const { rows } = await db.query(`insert into login_links (user_id, expires_at)
  select id, now() + interval '12 hours' from users where email = 'ana@exemplo.com' returning id`);
await db.end();
console.log(`\n  ABRA ESTE LINK PARA ENTRAR (vale uma vez):\n\n  ${signedUrl('login', rows[0].id)}\n`);
