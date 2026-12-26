import { z } from 'zod';
import { route } from '../../../lib/http.ts';
import { search } from '../../../lib/search.ts';

export const GET = route((tx, req) => search(tx, z.string().max(200).parse(req.nextUrl.searchParams.get('q'))));
