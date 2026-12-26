import { GetBucketCorsCommand, HeadBucketCommand, PutBucketCorsCommand } from '@aws-sdk/client-s3';
import pg from 'pg';
import { bucket, s3 } from '../lib/storage.ts';
import { migrate } from './migrate.ts';

/** Aplica as migrações e dá aos papéis restritos as senhas definidas no ambiente. */
export async function provisionDatabase() {
  const adminUrl = process.env.DATABASE_ADMIN_URL!;
  await migrate(adminUrl);
  const db = new pg.Client({ connectionString: adminUrl });
  await db.connect();
  for (const raw of [process.env.DATABASE_URL!, process.env.WORKER_DATABASE_URL!]) {
    const u = new URL(raw);
    await db.query(`alter role ${pg.escapeIdentifier(u.username)} login password ${pg.escapeLiteral(decodeURIComponent(u.password))}`);
  }
  await db.end();
}

const rule = () => ({ AllowedOrigins: [process.env.APP_ORIGIN!], AllowedMethods: ['GET', 'PUT'], AllowedHeaders: ['*'] });

/** O navegador envia e lê direto no storage, então o bucket precisa aceitar a origem do Acervo. */
export const allowBrowserUploads = () =>
  s3.send(new PutBucketCorsCommand({ Bucket: bucket, CORSConfiguration: { CORSRules: [rule()] } }));

// Em produção roda a cada publicação, antes da aplicação subir.
if (import.meta.main) {
  for (const Bucket of [bucket, process.env.S3_BACKUP_BUCKET!]) {
    await s3.send(new HeadBucketCommand({ Bucket })).catch((e: Error) => {
      console.error(`Não consegui acessar o bucket ${Bucket} (${e.name}). Confira nome, endpoint e chaves do storage.`);
      process.exit(1);
    });
  }
  await provisionDatabase();
  try {
    await allowBrowserUploads();
  } catch (e) {
    // Chaves restritas a objetos (o recomendado) não alteram a configuração do bucket.
    const current = await s3.send(new GetBucketCorsCommand({ Bucket: bucket })).catch(() => null);
    if (!current?.CORSRules?.some((r) => r.AllowedOrigins?.includes(process.env.APP_ORIGIN!) && r.AllowedMethods?.includes('GET')))
      console.warn(`ATENÇÃO: não consegui configurar o CORS do bucket ${bucket} (${(e as Error).name}). Confira no painel do storage se esta regra existe, ou envios e visualização vão falhar:\n${JSON.stringify([rule()])}`);
  }
  console.log('Banco pronto.');
}
