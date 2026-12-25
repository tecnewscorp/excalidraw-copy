import { invalid } from './errors.ts';

const digit = (chars: string, weights: number[]) => {
  const rest = [...chars].reduce((sum, c, i) => sum + (c.charCodeAt(0) - 48) * weights[i]!, 0) % 11;
  return rest < 2 ? 0 : 11 - rest;
};
const CNPJ = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const CPF = [11, 10, 9, 8, 7, 6, 5, 4, 3, 2];

/** Aceita CPF e CNPJ, inclusive o CNPJ alfanumérico. Devolve sem pontuação. */
export function cleanTaxId(raw: string) {
  const id = raw.toUpperCase().replace(/[.\/\-\s]/g, '');
  if (!id) return null;
  const repeated = /^(.)\1*$/.test(id);
  if (/^[A-Z0-9]{12}\d{2}$/.test(id) && !repeated) {
    const a = digit(id.slice(0, 12), CNPJ.slice(1));
    if (id.endsWith(`${a}${digit(id.slice(0, 12) + a, CNPJ)}`)) return id;
  }
  if (/^\d{11}$/.test(id) && !repeated) {
    const a = digit(id.slice(0, 9), CPF.slice(1));
    if (id.endsWith(`${a}${digit(id.slice(0, 9) + a, CPF)}`)) return id;
  }
  throw invalid('CNPJ ou CPF inválido. Confira os números.');
}
