// Public futures market data (USDT-M perpetuals). Binance primary, Bybit fallback.
// No API keys needed — read-only market data only.

export const TIMEFRAMES = [
  { key: '1m', label: '1m', ms: 60e3, bybit: '1' },
  { key: '5m', label: '5m', ms: 300e3, bybit: '5' },
  { key: '15m', label: '15m', ms: 900e3, bybit: '15' },
  { key: '1h', label: '1H', ms: 3600e3, bybit: '60' },
  { key: '4h', label: '4H', ms: 14400e3, bybit: '240' },
  { key: '1d', label: '1D', ms: 86400e3, bybit: 'D' },
];
export const tfMs = (tf) => TIMEFRAMES.find((t) => t.key === tf)?.ms ?? 900e3;

let provider = null; // 'binance' | 'bybit'
export const getProvider = () => provider;

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

const binanceKlines = async (symbol, tf, limit) => {
  const d = await fetchJson(`https://fapi.binance.com/fapi/v1/klines?symbol=${symbol}&interval=${tf}&limit=${limit}`);
  return d.map((k) => ({ time: k[0] / 1000, open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }));
};
const bybitKlines = async (symbol, tf, limit) => {
  const iv = TIMEFRAMES.find((t) => t.key === tf).bybit;
  const d = await fetchJson(`https://api.bybit.com/v5/market/kline?category=linear&symbol=${symbol}&interval=${iv}&limit=${Math.min(limit, 1000)}`);
  if (d.retCode !== 0) throw new Error(d.retMsg);
  return d.result.list
    .map((k) => ({ time: +k[0] / 1000, open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }))
    .reverse();
};

export async function fetchCandles(symbol, tf, limit = 500) {
  const order = provider === 'bybit' ? [['bybit', bybitKlines], ['binance', binanceKlines]] : [['binance', binanceKlines], ['bybit', bybitKlines]];
  let lastErr;
  for (const [name, fn] of order) {
    try { const c = await fn(symbol, tf, limit); provider = name; return c; } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

export async function fetchTickers() {
  const tryBinance = async () => {
    const d = await fetchJson('https://fapi.binance.com/fapi/v1/ticker/24hr');
    return Object.fromEntries(d.map((t) => [t.symbol, { price: +t.lastPrice, changePct: +t.priceChangePercent, volume: +t.quoteVolume }]));
  };
  const tryBybit = async () => {
    const d = await fetchJson('https://api.bybit.com/v5/market/tickers?category=linear');
    return Object.fromEntries(d.result.list.map((t) => [t.symbol, { price: +t.lastPrice, changePct: +t.price24hPcnt * 100, volume: +t.turnover24h }]));
  };
  if (provider === 'bybit') return tryBybit().catch(tryBinance);
  return tryBinance().catch(tryBybit);
}

/** Subscribe to live klines. onBar({time,open,high,low,close,volume,closed}). Returns unsubscribe fn. */
export function subscribeKlines(symbol, tf, onBar) {
  let ws, ping, stopped = false, retry;
  const connect = () => {
    if (stopped) return;
    if (provider === 'bybit') {
      ws = new WebSocket('wss://stream.bybit.com/v5/public/linear');
      const iv = TIMEFRAMES.find((t) => t.key === tf).bybit;
      ws.onopen = () => {
        ws.send(JSON.stringify({ op: 'subscribe', args: [`kline.${iv}.${symbol}`] }));
        ping = setInterval(() => ws.readyState === 1 && ws.send('{"op":"ping"}'), 20000);
      };
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        (m.data || []).forEach((k) => onBar({ time: k.start / 1000, open: +k.open, high: +k.high, low: +k.low, close: +k.close, volume: +k.volume, closed: k.confirm }));
      };
    } else {
      ws = new WebSocket(`wss://fstream.binance.com/ws/${symbol.toLowerCase()}@kline_${tf}`);
      ws.onmessage = (e) => {
        const { k } = JSON.parse(e.data);
        if (k) onBar({ time: k.t / 1000, open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v, closed: k.x });
      };
    }
    ws.onclose = () => { clearInterval(ping); if (!stopped) retry = setTimeout(connect, 3000); };
    ws.onerror = () => ws.close();
  };
  connect();
  return () => { stopped = true; clearTimeout(retry); clearInterval(ping); ws && ws.close(); };
}
