import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '@fontsource-variable/schibsted-grotesk';
import './globals.css';

export const metadata: Metadata = { title: 'Acervo', description: 'Documentos da sua empresa, com versões e histórico.' };

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="pt-BR"><body>{children}</body></html>;
}
