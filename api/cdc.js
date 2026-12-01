// Vercel Edge Function: read-only proxy for Crypto.com Exchange PUBLIC market data.
// Used only if the browser can't call api.crypto.com directly (CORS). Never handles keys or orders.
export const config = { runtime: 'edge' };

const ALLOWED = new Set(['get-candlestick', 'get-tickers', 'get-instruments']);

export default async function handler(req) {
  const url = new URL(req.url);
  const method = url.searchParams.get('method');
  if (!ALLOWED.has(method)) return new Response(JSON.stringify({ error: 'method not allowed' }), { status: 400 });
  url.searchParams.delete('method');
  const upstream = `https://api.crypto.com/exchange/v1/public/${method}?${url.searchParams.toString()}`;
  const r = await fetch(upstream, { headers: { accept: 'application/json' } });
  return new Response(await r.text(), {
    status: r.status,
    headers: { 'content-type': 'application/json', 'cache-control': 's-maxage=2, stale-while-revalidate=5' },
  });
}
