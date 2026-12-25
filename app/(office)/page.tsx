import { z } from 'zod';
import { Browser } from '../Browser.tsx';

export default async function Page({ searchParams }: { searchParams: Promise<{ pasta?: string }> }) {
  const folder = z.uuid().safeParse((await searchParams).pasta).data ?? null;
  return <Browser key={folder} folder={folder} />;
}
