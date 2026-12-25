'use client';
import { useState } from 'react';
import { api } from '../client.ts';

export function Login() {
  const [error, setError] = useState('');
  const [sentTo, setSentTo] = useState('');
  if (sentTo) return <div aria-live="polite">
    <p>Se <b>{sentTo}</b> tiver uma conta, o link de acesso chega em instantes. Ele vale por 15 minutos.</p>
    <p className="hint">Não chegou? Confira a caixa de spam.</p>
    <button className="link" onClick={() => setSentTo('')}>Usar outro email</button>
  </div>;
  return (
    <form onSubmit={async (e) => {
      e.preventDefault();
      const email = String(new FormData(e.currentTarget).get('email'));
      setError('');
      try { await api('/api/session', 'POST', { email }); setSentTo(email); } catch (err) { setError((err as Error).message); }
    }}>
      <label htmlFor="email">Email de trabalho</label>
      <input id="email" name="email" type="email" required autoComplete="email" />
      <button className="primary">Receber link de acesso</button>
      {error && <p role="alert" className="error">{error}</p>}
    </form>
  );
}
