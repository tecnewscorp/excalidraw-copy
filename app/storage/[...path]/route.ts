// Só na demonstração (STORAGE_VIA_APP): repassa envios e downloads já assinados ao storage local.
// Os cabeçalhos do túnel ficam de fora porque entrariam na conferência da assinatura.
const forward = async (req: Request) => {
  if (!process.env.STORAGE_VIA_APP) return new Response(null, { status: 404 });
  const { pathname, search } = new URL(req.url);
  const range = req.headers.get('range');
  const r = await fetch(process.env.S3_ENDPOINT + pathname.slice('/storage'.length) + search, {
    method: req.method, headers: range ? { range } : {}, cache: 'no-store',
    ...(req.method === 'PUT' && { body: await req.arrayBuffer() }), // partes de até 8 MB
  });
  const headers = new Headers();
  for (const h of ['content-type', 'content-length', 'content-disposition', 'content-range', 'etag']) {
    const v = r.headers.get(h);
    if (v) headers.set(h, v);
  }
  return new Response(r.body, { status: r.status, headers });
};
export { forward as GET, forward as PUT };
