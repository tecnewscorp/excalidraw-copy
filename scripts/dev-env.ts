// Cria o .env de desenvolvimento na primeira vez. Nunca altera um que já existe.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

if (!existsSync('.env')) {
  const env = readFileSync('.env.example', 'utf8')
    .replace(/^SESSION_SECRET=.*$/m, `SESSION_SECRET=${randomBytes(32).toString('hex')}`)
    .replace(/^ANTIVIRUS=.*$/m, 'ANTIVIRUS=off');
  writeFileSync('.env', env, { mode: 0o600 });
  console.log('.env criado, com o antivírus desligado.');
}
