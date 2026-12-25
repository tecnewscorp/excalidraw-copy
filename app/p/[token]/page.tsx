import type { Metadata } from 'next';
import { withPortal } from '../../../lib/db.ts';
import { AppError } from '../../../lib/errors.ts';
import { portalView } from '../../../lib/portal.ts';
import { Portal, type PortalData } from './Portal.tsx';

export const metadata: Metadata = { title: 'Enviar documentos', robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const data = await withPortal(token, portalView).catch((e) => { if (e instanceof AppError) return null; throw e; });
  if (!data) return <main className="portal"><h1>Este link não está mais disponível</h1><p>Peça um novo ao seu escritório de contabilidade.</p></main>;
  return <Portal token={token} initial={data as PortalData} />;
}
