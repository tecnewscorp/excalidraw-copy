'use client';
import { useState } from 'react';
import { api } from './client.ts';

/** O link só é gasto neste clique: verificadores de email abrem a página, mas não apertam o botão. */
export function ConfirmButton({ url, token, label }: { url: string; token: string; label: string }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return <>
    <button className="primary" disabled={busy} onClick={async () => {
      setBusy(true); setError('');
      try { await api(url, 'POST', { token }); location.replace('/solicitacoes'); } catch (e) { setError((e as Error).message); setBusy(false); }
    }}>{label}</button>
    {error && <p role="alert" className="error">{error} <a href="/entrar">Ir para a entrada</a></p>}
  </>;
}
