'use client';
import { useState } from 'react';
import { api } from '../client.ts';

export function Signup({ source }: { source: 'direct' | 'share' }) {
  const [error, setError] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [busy, setBusy] = useState(false);
  if (sentTo) return <div aria-live="polite">
    <p>Enviamos um email para <b>{sentTo}</b>. Abra o link em até 1 hora para começar.</p>
    <p className="hint">Se você já tem conta, o link leva direto a ela. Não chegou? Confira a caixa de spam.</p>
    <button className="link" onClick={() => setSentTo('')}>Corrigir os dados</button>
  </div>;
  return (
    <form onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const email = String(f.get('email'));
      setError(''); setBusy(true);
      try {
        await api('/api/signup', 'POST', { name: f.get('name'), org: f.get('org'), email, source });
        setSentTo(email);
      } catch (err) { setError((err as Error).message); }
      setBusy(false);
    }}>
      <label htmlFor="name">Seu nome</label>
      <input id="name" name="name" required maxLength={120} autoComplete="name" />
      <label htmlFor="org">Nome da empresa ou do espaço</label>
      <input id="org" name="org" required maxLength={120} autoComplete="organization" />
      <label htmlFor="email">Email</label>
      <input id="email" name="email" type="email" required maxLength={254} autoComplete="email" />
      <button className="primary" disabled={busy}>Criar conta grátis</button>
      {error && <p role="alert" className="error">{error}</p>}
      <p>Já tem conta? <a href="/entrar">Entrar</a></p>
    </form>
  );
}
