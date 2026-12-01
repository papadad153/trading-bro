// Public futures market data (USD-margined perpetuals). Read-only: no API keys, no order placement.
// Sources: Binance USDⓈ-M (default), Bybit linear (automatic fallback if Binance is unreachable).
// App symbols use the "BTCUSDT" form; each provider maps to its own instrument name.

export const TIMEFRAMES = [
  { key: '1m', label: '1m', ms: 60e3, bybit: '1' },
  { key: '5m', label: '5m', ms: 300e3, bybit: '5' },
  { key: '15m', label: '15m', ms: 900e3, bybit: '15' },
  { key: '1h', label: '1H', ms: 3600e3, bybit: '60' },
  { key: '4h', label: '4H', ms: 14400e3, bybit: '240' },
  { key: '1d', label: '1D', ms: 86400e3, bybit: 'D' },
];
export const tfMs = (tf) => TIMEFRAMES.find((t) => t.key === tf)?.ms ?? 900e3;
const tfOf = (tf) => TIMEFRAMES.find((t) => t.key === tf);

export const SOURCES = [
  { key: 'binance', label: 'Binance' },
  { key: 'bybit', label: 'Bybit' },
];

const base = (sym) => sym.replace(/USDT$/, '');

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

const P = {
  binance: {
    pageSize: 1500,
    async klines(symbol, tf, limit, end) {
      const d = await fetchJson(`https://fapi.binance.com/fapi/v1/klines?symbol=${symbol}&interval=${tf}&limit=${Math.min(limit, 1500)}${end ? `&endTime=${end}` : ''}`);
      return d.map((k) => ({ time: k[0] / 1000, open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }));
    },
    async tickers() {
      const d = await fetchJson('https://fapi.binance.com/fapi/v1/ticker/24hr');
      return Object.fromEntries(d.map((t) => [t.symbol, { price: +t.lastPrice, changePct: +t.priceChangePercent, volume: +t.quoteVolume }]));
    },
    ws(symbol, tf, onBar) {
      const ws = new WebSocket(`wss://fstream.binance.com/ws/${symbol.toLowerCase()}@kline_${tf}`);
      ws.onmessage = (e) => {
        const { k } = JSON.parse(e.data);
        if (k) onBar({ time: k.t / 1000, open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v, closed: k.x });
      };
      return ws;
    },
  },
  bybit: {
    pageSize: 1000,
    async klines(symbol, tf, limit, end) {
      const d = await fetchJson(`https://api.bybit.com/v5/market/kline?category=linear&symbol=${symbol}&interval=${tfOf(tf).bybit}&limit=${Math.min(limit, 1000)}${end ? `&end=${end}` : ''}`);
      if (d.retCode !== 0) throw new Error(d.retMsg);
      return d.result.list.map((k) => ({ time: +k[0] / 1000, open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] })).reverse();
    },
    async tickers() {
      const d = await fetchJson('https://api.bybit.com/v5/market/tickers?category=linear');
      return Object.fromEntries(d.result.list.map((t) => [t.symbol, { price: +t.lastPrice, changePct: +t.price24hPcnt * 100, volume: +t.turnover24h }]));
    },
    ws(symbol, tf, onBar) {
      const ws = new WebSocket('wss://stream.bybit.com/v5/public/linear');
      let ping;
      ws.onopen = () => {
        ws.send(JSON.stringify({ op: 'subscribe', args: [`kline.${tfOf(tf).bybit}.${symbol}`] }));
        ping = setInterval(() => ws.readyState === 1 && ws.send('{"op":"ping"}'), 20000);
      };
      ws.addEventListener('close', () => clearInterval(ping));
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        (m.data || []).forEach((k) => onBar({ time: k.start / 1000, open: +k.open, high: +k.high, low: +k.low, close: +k.close, volume: +k.volume, closed: k.confirm }));
      };
      return ws;
    },
  },
};

let preferred = 'binance';
let active = null;
export const setPreferredSource = (s) => { if (P[s]) { preferred = s; active = null; } };
export const getProvider = () => active;
const order = () => [active || preferred, ...SOURCES.map((s) => s.key)].filter((v, i, a) => a.indexOf(v) === i);

/** Recent candles (pages automatically when more are needed than one request returns). */
export const fetchCandles = (symbol, tf, limit = 500) => fetchHistory(symbol, tf, limit);

export async function fetchTickers() {
  let lastErr;
  for (const name of order()) {
    try { return await P[name].tickers(); } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

/** Subscribe to live klines on the active source. onBar({time,open,high,low,close,volume,closed}). Returns unsubscribe fn. */
export function subscribeKlines(symbol, tf, onBar) {
  let ws, stopped = false, retry;
  const connect = () => {
    if (stopped) return;
    ws = P[active || preferred].ws(symbol, tf, onBar);
    ws.addEventListener('close', () => { if (!stopped) retry = setTimeout(connect, 3000); });
    ws.addEventListener('error', () => ws.close());
  };
  connect();
  return () => { stopped = true; clearTimeout(retry); ws && ws.close(); };
}

/**
 * Long history for backtests: pages backwards until `bars` candles are loaded or the source runs out.
 * onProgress(loaded, target) is called after each page.
 */
export async function fetchHistory(symbol, tf, bars, onProgress) {
  let lastErr;
  for (const name of order()) {
    try {
      const p = P[name];
      const map = new Map();
      let end = null, guard = 0;
      while (map.size < bars && guard++ < 60) {
        const page = await p.klines(symbol, tf, Math.min(p.pageSize, bars - map.size + 1), end);
        if (!page.length) break;
        const before = map.size;
        for (const c of page) map.set(c.time, c);
        onProgress?.(Math.min(map.size, bars), bars);
        if (map.size === before) break; // no older data
        end = page[0].time * 1000 - 1;
      }
      const out = [...map.values()].sort((a, b) => a.time - b.time).slice(-bars);
      if (!out.length) throw new Error('no data');
      active = name;
      return out;
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

/** Latest funding rate (% per 8h) for crowding warnings. Binance public endpoint; null if unavailable. */
export async function fetchFunding(symbol) {
  try {
    const d = await fetchJson(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${symbol}`);
    return { ratePct: +d.lastFundingRate * 100, nextTime: d.nextFundingTime };
  } catch { return null; }
}
