// Pure indicator functions. Input arrays are numbers; output arrays align by index (null where undefined).

export function sma(values, period) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function ema(values, period) {
  const out = new Array(values.length).fill(null);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let prev = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

// Wilder's RSI
export function rsi(values, period = 14) {
  const out = new Array(values.length).fill(null);
  if (values.length <= period) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (d >= 0) gain += d; else loss -= d;
  }
  let avgG = gain / period, avgL = loss / period;
  out[period] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    avgG = (avgG * (period - 1) + Math.max(d, 0)) / period;
    avgL = (avgL * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
  }
  return out;
}

export function macd(values, fast = 12, slow = 26, signal = 9) {
  const ef = ema(values, fast);
  const es = ema(values, slow);
  const line = values.map((_, i) => (ef[i] != null && es[i] != null ? ef[i] - es[i] : null));
  const start = line.findIndex((v) => v != null);
  const sig = new Array(values.length).fill(null);
  if (start >= 0) {
    const e = ema(line.slice(start), signal);
    e.forEach((v, j) => (sig[start + j] = v));
  }
  const hist = line.map((v, i) => (v != null && sig[i] != null ? v - sig[i] : null));
  return { line, signal: sig, hist };
}

export function bollinger(values, period = 20, mult = 2) {
  const mid = sma(values, period);
  const upper = new Array(values.length).fill(null);
  const lower = new Array(values.length).fill(null);
  for (let i = period - 1; i < values.length; i++) {
    let s = 0;
    for (let j = i - period + 1; j <= i; j++) s += (values[j] - mid[i]) ** 2;
    const sd = Math.sqrt(s / period);
    upper[i] = mid[i] + mult * sd;
    lower[i] = mid[i] - mult * sd;
  }
  return { mid, upper, lower };
}

// Wilder's ATR. candles: [{high, low, close}]
export function atr(candles, period = 14) {
  const out = new Array(candles.length).fill(null);
  if (candles.length <= period) return out;
  const tr = candles.map((c, i) =>
    i === 0 ? c.high - c.low
      : Math.max(c.high - c.low, Math.abs(c.high - candles[i - 1].close), Math.abs(c.low - candles[i - 1].close))
  );
  let prev = tr.slice(1, period + 1).reduce((a, b) => a + b, 0) / period;
  out[period] = prev;
  for (let i = period + 1; i < candles.length; i++) {
    prev = (prev * (period - 1) + tr[i]) / period;
    out[i] = prev;
  }
  return out;
}

// Session-agnostic rolling VWAP over `period` candles
export function vwap(candles, period = 50) {
  const out = new Array(candles.length).fill(null);
  let pv = 0, vol = 0;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const tp = (c.high + c.low + c.close) / 3;
    pv += tp * c.volume; vol += c.volume;
    if (i >= period) {
      const o = candles[i - period];
      pv -= ((o.high + o.low + o.close) / 3) * o.volume; vol -= o.volume;
    }
    if (i >= period - 1 && vol > 0) out[i] = pv / vol;
  }
  return out;
}

// Wilder's ADX — trend strength (0–100). >20–25 = trending, <20 = ranging.
export function adx(candles, period = 14) {
  const n = candles.length, out = new Array(n).fill(null);
  if (n < period * 2 + 1) return out;
  const tr = [0], pdm = [0], ndm = [0];
  for (let i = 1; i < n; i++) {
    const c = candles[i], p = candles[i - 1];
    const up = c.high - p.high, dn = p.low - c.low;
    pdm.push(up > dn && up > 0 ? up : 0);
    ndm.push(dn > up && dn > 0 ? dn : 0);
    tr.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  let atr = 0, sp = 0, sn = 0;
  for (let i = 1; i <= period; i++) { atr += tr[i]; sp += pdm[i]; sn += ndm[i]; }
  const dx = new Array(n).fill(null);
  for (let i = period; i < n; i++) {
    if (i > period) { atr = atr - atr / period + tr[i]; sp = sp - sp / period + pdm[i]; sn = sn - sn / period + ndm[i]; }
    const pdi = atr ? (100 * sp) / atr : 0, ndi = atr ? (100 * sn) / atr : 0;
    dx[i] = pdi + ndi ? (100 * Math.abs(pdi - ndi)) / (pdi + ndi) : 0;
  }
  let a = 0;
  for (let i = period; i < period * 2; i++) a += dx[i];
  a /= period; out[period * 2 - 1] = a;
  for (let i = period * 2; i < n; i++) { a = (a * (period - 1) + dx[i]) / period; out[i] = a; }
  return out;
}

export const lowest = (candles, i, lookback) => { let m = Infinity; for (let k = Math.max(0, i - lookback + 1); k <= i; k++) m = Math.min(m, candles[k].low); return m; };
export const highest = (candles, i, lookback) => { let m = -Infinity; for (let k = Math.max(0, i - lookback + 1); k <= i; k++) m = Math.max(m, candles[k].high); return m; };
