import type { ReactNode } from 'react';

export type Scan = 'pending' | 'clean' | 'infected' | 'unscanned';

/** Link de download conforme o resultado do antivírus. */
export function FileLink({ id, version, scan, className, base = '/api/nodes', children }: { id: string; base?: string; version?: number; scan: Scan; className?: string; children: ReactNode }) {
  if (scan === 'pending') return <span>{children} <small className="hint">Verificando segurança</small></span>;
  if (scan === 'infected') return <span>{children} <small className="error">Bloqueado pelo antivírus</small></span>;
  const query = new URLSearchParams({ ...(version && { version: String(version) }), ...(scan === 'unscanned' && { confirm: '1' }) });
  return <a className={className} href={`${base}/${id}/download${query.size ? `?${query}` : ''}`} onClick={(e) => {
    if (scan === 'unscanned' && !confirm('O antivírus não conseguiu verificar este arquivo. Baixe só se confia em quem enviou. Continuar?')) e.preventDefault();
  }}>{children}</a>;
}
