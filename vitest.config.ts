import { defineConfig } from 'vitest/config';

process.loadEnvFile('.env');
process.env.BILLING = 'simulated';
process.env.AI = 'simulated';
// Banco separado: os testes nunca tocam os dados de desenvolvimento.
for (const k of ['DATABASE_ADMIN_URL', 'DATABASE_URL', 'WORKER_DATABASE_URL']) {
  const u = new URL(process.env[k]!);
  u.pathname = '/acervo_test';
  process.env[k] = u.href;
}

export default defineConfig({ test: { globalSetup: './tests/setup.ts', testTimeout: 30_000, fileParallelism: false } });
