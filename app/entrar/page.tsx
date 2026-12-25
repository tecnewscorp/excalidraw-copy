import { devLoginEnabled } from '../../lib/session.ts';
import { Login } from './Login.tsx';

export const dynamic = 'force-dynamic';

export default function Page() {
  return (
    <main className="login">
      <h1>Acervo</h1>
      {devLoginEnabled() ? <Login /> : <p>O login ainda não foi configurado neste ambiente. Fale com o administrador.</p>}
    </main>
  );
}
