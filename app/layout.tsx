import { PRODUCT } from '../lib/brand.ts';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '@fontsource-variable/schibsted-grotesk';
import './globals.css';

export const metadata: Metadata = { title: PRODUCT, description: 'Seus arquivos, com versões, permissões e histórico.' };

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="pt-BR"><body>{children}</body></html>;
}
