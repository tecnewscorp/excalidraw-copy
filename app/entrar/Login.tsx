'use client';
import { useState } from 'react';
import { api } from '../client.ts';

export function Login() {
  const [error, setError] = useState('');
  return (
    <form onSubmit={async (e) => {
      e.preventDefault();
      const email = new FormData(e.currentTarget).get('email');
      try {
        await api('/api/session', 'POST', { email });
        location.assign('/solicitacoes');
      } catch (err) { setError((err as Error).message); }
    }}>
      <label htmlFor="email">Email</label>
      <input id="email" name="email" type="email" required autoComplete="email" />
      <button className="primary">Entrar</button>
      <p className="hint">Acesso de desenvolvimento, sem senha.</p>
      {error && <p role="alert" className="error">{error}</p>}
    </form>
  );
}
