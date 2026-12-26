import { expect, test } from 'vitest';
import { overLimit } from '../lib/rate-limit.ts';

const req = (ip: string | null, method = 'POST', path = '/api/session') =>
  ({ method, url: `http://x${path}`, headers: new Headers(ip ? { 'x-real-ip': ip } : {}) });

test('limita pedidos de acesso por IP e libera depois da janela', () => {
  const t = 1_000_000;
  for (let i = 0; i < 20; i++) expect(overLimit(req('1.1.1.1'), t)).toBe(false);
  expect(overLimit(req('1.1.1.1'), t)).toBe(true);
  expect(overLimit(req('2.2.2.2'), t)).toBe(false);
  expect(overLimit(req('1.1.1.1', 'PUT'), t)).toBe(false);
  expect(overLimit(req('1.1.1.1', 'GET', '/api/portal/x'), t)).toBe(false);
  expect(overLimit(req('1.1.1.1'), t + 600_000)).toBe(false);
});
test('sem proxy não limita', () => {
  for (let i = 0; i < 50; i++) expect(overLimit(req(null))).toBe(false);
});
test('limita tentativas de senha de um link sem travar a navegação', () => {
  const t = 1_000_000;
  for (let i = 0; i < 30; i++) expect(overLimit(req('3.3.3.3', 'POST', '/api/share/x'), t)).toBe(false);
  expect(overLimit(req('3.3.3.3', 'POST', '/api/share/x'), t)).toBe(true);
  expect(overLimit(req('3.3.3.3', 'GET', '/api/share/x'), t)).toBe(false);
});
test('limita cadastros por IP', () => {
  for (let i = 0; i < 20; i++) expect(overLimit(req('4.4.4.4', 'POST', '/api/signup'), 1_000_000)).toBe(false);
  expect(overLimit(req('4.4.4.4', 'POST', '/api/signup'), 1_000_000)).toBe(true);
});
