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

/**
 * Fair Value Gaps (3-candle imbalance).
 *  Bullish FVG: candle[i-2].high < candle[i].low  → zone [high of candle 1, low of candle 3]
 *  Bearish FVG: candle[i-2].low  > candle[i].high → zone [high of candle 3, low of candle 1]
 * Tracks mitigation on later candles: 'open' (untouched), 'partial' (price entered the zone), 'filled' (traded through it).
 * minAtr: ignore gaps smaller than minAtr × ATR(14) (filters noise on 1m/5m).
 * Returns zones newest last: {type, top, bottom, mid, startTime, startIndex, status, filledTime, touchedTime}
 */
export function fvg(candles, { minAtr = 0.1, atrValues = null } = {}) {
  const a = atrValues || atr(candles, 14);
  const zones = [];
  const open = []; // zones not yet filled
  for (let i = 2; i < candles.length; i++) {
    const c = candles[i];
    // 1) update existing open zones with this candle (zones created at i are checked from i+1)
    for (let k = open.length - 1; k >= 0; k--) {
      const z = open[k];
      if (z.type === 'bull') {
        if (c.low <= z.bottom) { z.status = 'filled'; z.filledTime = c.time; open.splice(k, 1); }
        else if (c.low < z.top && z.status === 'open') { z.status = 'partial'; z.touchedTime = c.time; }
      } else {
        if (c.high >= z.top) { z.status = 'filled'; z.filledTime = c.time; open.splice(k, 1); }
        else if (c.high > z.bottom && z.status === 'open') { z.status = 'partial'; z.touchedTime = c.time; }
      }
    }
    // 2) new gap formed by candles i-2, i-1, i
    const c1 = candles[i - 2], min = (a[i] ?? a[i - 1] ?? 0) * minAtr;
    let z = null;
    if (c1.high < c.low && c.low - c1.high >= min) z = { type: 'bull', bottom: c1.high, top: c.low };
    else if (c1.low > c.high && c1.low - c.high >= min) z = { type: 'bear', bottom: c.high, top: c1.low };
    if (z) {
      Object.assign(z, { mid: (z.top + z.bottom) / 2, startTime: candles[i - 1].time, startIndex: i - 1, status: 'open', filledTime: null, touchedTime: null });
      zones.push(z); open.push(z);
    }
  }
  return zones;
}

/** Nearest unfilled bullish FVG below price and bearish FVG above price. */
export function nearestFvg(zones, price) {
  let bull = null, bear = null;
  for (const z of zones) {
    if (z.status === 'filled') continue;
    if (z.type === 'bull' && z.top <= price * 1.0000001 && (!bull || z.top > bull.top)) bull = z;
    if (z.type === 'bear' && z.bottom >= price * 0.9999999 && (!bear || z.bottom < bear.bottom)) bear = z;
  }
  return { bull, bear };
}

/**
 * Order blocks (Smart Money Concepts).
 *  Swing highs/lows are pivots with `swing` candles on each side (confirmed `swing` candles later).
 *  Bullish OB: when a candle CLOSES above the latest swing high (break of structure), the order block is the last
 *  bearish candle (close < open) with the lowest low between that swing high and the break → zone = its low–high.
 *  Bearish OB: mirror — close below the latest swing low → last bullish candle with the highest high → zone.
 *  Status: 'open' → 'tested' (price came back into the zone) → 'broken' (a candle closed through the far side).
 * Returns zones: {kind:'ob', type:'bull'|'bear', top, bottom, mid, startTime, startIndex, breakTime, status, brokenTime, touchedTime}
 */
export function orderBlocks(candles, { swing = 10 } = {}) {
  const n = candles.length, zones = [], active = [];
  let sh = null, sl = null; // latest confirmed swing high / low {price, index, used}
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    // 1) update active zones with this candle
    for (let k = active.length - 1; k >= 0; k--) {
      const z = active[k];
      if (i <= z.breakIndex) continue;
      if (z.type === 'bull') {
        if (c.close < z.bottom) { z.status = 'broken'; z.brokenTime = c.time; active.splice(k, 1); }
        else if (c.low <= z.top && z.status === 'open') { z.status = 'tested'; z.touchedTime = c.time; }
      } else {
        if (c.close > z.top) { z.status = 'broken'; z.brokenTime = c.time; active.splice(k, 1); }
        else if (c.high >= z.bottom && z.status === 'open') { z.status = 'tested'; z.touchedTime = c.time; }
      }
    }
    // 2) confirm a pivot at p = i - swing
    const p = i - swing;
    if (p >= swing) {
      let isH = true, isL = true;
      for (let k = p - swing; k <= p + swing; k++) {
        if (k === p) continue;
        if (candles[k].high >= candles[p].high) isH = false;
        if (candles[k].low <= candles[p].low) isL = false;
      }
      if (isH) sh = { price: candles[p].high, index: p, used: false };
      if (isL) sl = { price: candles[p].low, index: p, used: false };
    }
    // 3) break of structure → order block
    if (sh && !sh.used && c.close > sh.price) {
      sh.used = true;
      let best = -1, bestAny = -1;
      for (let k = sh.index; k < i; k++) {
        if (bestAny < 0 || candles[k].low < candles[bestAny].low) bestAny = k;
        if (candles[k].close < candles[k].open && (best < 0 || candles[k].low < candles[best].low)) best = k;
      }
      const k = best >= 0 ? best : bestAny;
      if (k >= 0) { const z = mkOb('bull', candles, k, i); zones.push(z); active.push(z); }
    }
    if (sl && !sl.used && c.close < sl.price) {
      sl.used = true;
      let best = -1, bestAny = -1;
      for (let k = sl.index; k < i; k++) {
        if (bestAny < 0 || candles[k].high > candles[bestAny].high) bestAny = k;
        if (candles[k].close > candles[k].open && (best < 0 || candles[k].high > candles[best].high)) best = k;
      }
      const k = best >= 0 ? best : bestAny;
      if (k >= 0) { const z = mkOb('bear', candles, k, i); zones.push(z); active.push(z); }
    }
  }
  return zones;
}
function mkOb(type, candles, k, i) {
  const ob = candles[k];
  return { kind: 'ob', type, top: ob.high, bottom: ob.low, mid: (ob.high + ob.low) / 2, startTime: ob.time, startIndex: k,
    breakTime: candles[i].time, breakIndex: i, status: 'open', brokenTime: null, touchedTime: null };
}

/** Nearest active bullish order block below price and bearish order block above price. */
export function nearestOb(zones, price) {
  let bull = null, bear = null;
  for (const z of zones) {
    if (z.status === 'broken') continue;
    if (z.type === 'bull' && z.top <= price * 1.0000001 && (!bull || z.top > bull.top)) bull = z;
    if (z.type === 'bear' && z.bottom >= price * 0.9999999 && (!bear || z.bottom < bear.bottom)) bear = z;
  }
  return { bull, bear };
}
