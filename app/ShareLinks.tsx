'use client';
import { useState } from 'react';
import { PLANS } from '../lib/plan.ts';
import { api, formatDate } from './client.ts';
import { useLoad } from './useLoad.ts';

type Share = { id: string; url: string; expiresAt: string | null; password: boolean; downloads: number; author: string | null };

export function ShareLinks({ id, kind, onChange }: { id: string; kind: 'folder' | 'file'; onChange: () => Promise<void> }) {
  const { data, error, act } = useLoad<{ shares: Share[]; canPassword: boolean }>(`/api/nodes/${id}/shares`);
  const [creating, setCreating] = useState(false);
  const [copied, setCopied] = useState('');
  const copy = async (s: { id: string; url: string }) => {
    await navigator.clipboard.writeText(s.url);
    setCopied(s.id);
    setTimeout(() => setCopied(''), 2000);
  };
  return (
    <section>
      <h3>Links de compartilhamento</h3>
      {error && <p role="alert" className="error">{error}</p>}
      <ul className="shares">{data?.shares.map((s) => <li key={s.id}>
        <div className="linkbox">
          <input readOnly value={s.url} aria-label="Link de compartilhamento" onFocus={(e) => e.target.select()} />
          <button onClick={() => void copy(s)}>{copied === s.id ? 'Copiado' : 'Copiar'}</button>
          <button onClick={async () => { if (confirm('Quem tem este link perde o acesso agora. Continuar?') && await act(() => api(`/api/shares/${s.id}`, 'DELETE'))) await onChange(); }}>Desativar</button>
        </div>
        <p className="hint">{s.expiresAt ? `Vale até ${formatDate(s.expiresAt)}` : 'Sem validade'}{s.password && ', com senha'}. {s.downloads === 1 ? '1 download' : `${s.downloads} downloads`}.</p>
      </li>)}</ul>
      {creating
        ? <form className="form" onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const days = Number(f.get('days')) || null;
            if (await act(() => api(`/api/nodes/${id}/shares`, 'POST', { days, password: String(f.get('password') ?? '') }))) { setCreating(false); await onChange(); }
          }}>
            <label>Validade<select name="days" defaultValue="7"><option value="1">1 dia</option><option value="7">7 dias</option><option value="30">30 dias</option><option value="">Sem validade</option></select></label>
            {data?.canPassword ? <label>Senha (opcional)<input name="password" type="text" minLength={6} maxLength={128} autoComplete="off" />
              <span className="hint">Ela não será mostrada de novo. Envie por outro canal, não junto com o link.</span></label>
              : <p className="hint">Proteger o link com senha faz parte do plano {PLANS.pro.name}.</p>}
            <div className="actions"><button className="primary">Criar link</button><button type="button" onClick={() => setCreating(false)}>Voltar</button></div>
          </form>
        : <div className="actions"><button onClick={() => setCreating(true)}>Criar link</button></div>}
      <p className="hint">{kind === 'folder' ? 'Quem tiver o link vê e baixa tudo que está ou entrar nesta pasta, sem poder alterar.' : 'Quem tiver o link vê e baixa a versão atual, sem poder alterar.'}</p>
    </section>
  );
}
