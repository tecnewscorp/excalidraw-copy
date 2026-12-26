// Demonstração completa com um comando: npm run demo
// Banco e storage em contêiner, dados de exemplo e um link de acesso pronto. Não envia emails.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const run = (cmd: string, ...args: string[]) => execFileSync(cmd, args, { stdio: 'inherit' });
run('node', 'scripts/dev-env.ts');

const { CODESPACE_NAME: codespace, GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: tunnel } = process.env;
Object.assign(process.env, {
  APP_ORIGIN: codespace ? `https://${codespace}-3000.${tunnel}` : 'http://localhost:3000',
  DEMO_ORIGIN: 'http://localhost:3000', STORAGE_VIA_APP: '1', MAIL_MODE: 'log', ANTIVIRUS: 'off', BILLING: 'simulated',
});
process.loadEnvFile('.env'); // não substitui o que já foi definido
process.env.AI ||= 'simulated';
if (!/^(localhost|127\.0\.0\.1|db)$/.test(new URL(process.env.DATABASE_ADMIN_URL!).hostname)) throw new Error('A demonstração só usa banco local.');

const healthy = () => fetch('http://localhost:3000/api/health').then((r) => r.ok, () => false);
const until = async (what: string, check: () => Promise<boolean>, seconds = 120) => {
  for (let i = 0; !(await check()); i++) {
    if (i >= seconds) throw new Error(`Tempo esgotado: ${what}.`);
    await sleep(1000);
  }
};

const children: ChildProcess[] = [];
if (!(await healthy())) {
  // No Codespaces os serviços já sobem junto com o ambiente.
  if (!process.env.DEMO_SERVICES_READY) run('docker', 'compose', 'up', '-d', 'db', 'storage');
  console.log('Preparando banco e storage...');
  const { default: pg } = await import('pg');
  await until('o banco não respondeu', async () => {
    const db = new pg.Client({ connectionString: new URL('/postgres', process.env.DATABASE_ADMIN_URL).href });
    return db.connect().then(() => db.end()).then(() => true, () => false);
  });
  await until('o storage não respondeu', () => fetch(process.env.S3_ENDPOINT!).then(() => true, () => false));
  run('node', 'scripts/dev-setup.ts');
  run('node', 'scripts/demo-data.ts');
  if (existsSync('node_modules/.bin/next')) run('node_modules/.bin/next', 'build');
  const start = (out: 'ignore' | 'inherit', ...args: string[]) => children.push(spawn('node', args, { stdio: ['ignore', out, 'inherit'], env: { ...process.env, NODE_ENV: 'production' } }));
  start('ignore', 'node_modules/next/dist/bin/next', 'start');
  start('inherit', 'scripts/worker.ts'); // mostra aqui os links que iriam por email
  await until('a aplicação não abriu', healthy);
}
run('node', 'scripts/demo-link.ts');

if (children.length) {
  console.log('Deixe este terminal aberto. Ctrl+C encerra. Outro link: npm run demo em um segundo terminal.\n');
  const end = () => { for (const c of children) c.kill(); };
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(s, end);
  await Promise.all(children.map((c) => new Promise((r) => c.on('exit', () => { end(); r(null); }))));
}
