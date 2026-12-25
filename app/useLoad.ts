'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from './client.ts';

/** Carrega dados da API e executa ações, recarregando em seguida. */
export function useLoad<T>(url: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setData(await api<T>(url)); } catch (e) { setError((e as Error).message); }
  }, [url]);
  useEffect(() => { void load(); }, [load]);
  const act = async (fn: () => Promise<unknown>) => {
    setError('');
    try { await fn(); await load(); return true; } catch (e) { setError((e as Error).message); return false; }
  };
  return { data, error, load, act };
}
