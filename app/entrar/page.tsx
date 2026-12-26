import { connection } from 'next/server';
import { PRODUCT } from '../../lib/brand.ts';
import { signupOpen } from '../../lib/plan.ts';
import { Login } from './Login.tsx';

export default async function Page() {
  await connection(); // a chave do cadastro é lida a cada visita, não no build
  return <main className="login"><h1>{PRODUCT}</h1><Login />{signupOpen() && <p className="other">Ainda não tem conta? <a href="/criar-conta">Criar conta grátis</a></p>}</main>;
}
