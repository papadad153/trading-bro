import { ema, sma, rsi, macd, bollinger, atr, adx, lowest, highest } from './indicators.js';

/* =====================================================================
 * Strategy v2 — trend-following pullback entries with independent filters
 *
 *  Signal score (0–100) on each CLOSED candle:
 *    EMA 9/21 cross (30) or alignment (15) · RSI momentum (25/15) · MACD (25/10)
 *    Bollinger tag (10) · LTF trend EMA200 (15) · HTF alignment (15) · ADX trend (10) · volume (±10)
 *  Vetoes (signal is blocked, not just down-scored):
 *    HTF trend against the trade (htf_filter) · ADX below adx_min (ranging market)
 *  Plan:
 *    Limit = pullback to EMA21 if it sits 0.1–1.0 ATR away, else close ∓ limit_offset_atr·ATR
 *    Stop  = beyond the swing low/high of the last swing_lookback candles + 0.2 ATR, clamped to 0.75–3 ATR
 *    TP1   = tp1_r × R (take tp1_pct%, move stop to breakeven)
 *    Runner = trail at peak ∓ trail_atr_mult × ATR; reward_risk × R shown as a reference target
 * ===================================================================== */

export const DEFAULT_STRATEGY = {
  ema_fast: 9, ema_slow: 21, ema_trend: 200,
  rsi_period: 14, rsi_overbought: 70, rsi_oversold: 30,
  atr_period: 14, atr_sl_mult: 1.5, reward_risk: 2.0, limit_offset_atr: 0.25,
  htf_filter: true, adx_min: 20, volume_filter: true, swing_lookback: 10,
  tp1_r: 1.0, tp1_pct: 50, trail_atr_mult: 2.5,
  maker_fee_pct: 0.02, taker_fee_pct: 0.05, slippage_pct: 0.02, funding_pct_8h: 0.01,
  min_score: 70, // only signals scoring at least this are traded (live + backtest)
  engine: 'v2', // 'v2' | 'classic' (original: no filters, ATR stop, full exit at 2R) | 'v3' (4H trend rider)
  v3_breakouts: true, v3_pullbacks: true, v3_shorts: true,
};
export const withDefaults = (s) => {
  const o = { ...DEFAULT_STRATEGY };
  for (const k of Object.keys(DEFAULT_STRATEGY)) if (s && s[k] != null) o[k] = typeof DEFAULT_STRATEGY[k] === 'boolean' ? !!s[k] : typeof DEFAULT_STRATEGY[k] === 'string' ? String(s[k]) : +s[k];
  return o;
};

/** Fallback minimum score; the live value is strategy.min_score (default 70). */
export const MIN_CONFIDENCE = 70;

/** Higher timeframe used for trend alignment. */
export const HTF = { '1m': '15m', '5m': '1h', '15m': '4h', '1h': '4h', '4h': '1d', '1d': null };

export function computeIndicators(candles, s = DEFAULT_STRATEGY) {
  s = withDefaults(s);
  const closes = candles.map((c) => c.close);
  return {
    e20: ema(closes, 20), e50: ema(closes, 50),
    emaFast: ema(closes, s.ema_fast),
    emaSlow: ema(closes, s.ema_slow),
    emaTrend: ema(closes, s.ema_trend),
    rsi: rsi(closes, s.rsi_period),
    macd: macd(closes),
    bb: bollinger(closes),
    atr: atr(candles, s.atr_period),
    adx: adx(candles, 14),
    volSma: sma(candles.map((c) => c.volume || 0), 20),
    htf: null,
  };
}

/**
 * Higher-timeframe trend per LTF candle, with NO lookahead: an HTF candle only counts once it has closed
 * by the close of the LTF candle. Trend = HTF close vs HTF EMA50 and EMA50 slope over 3 HTF candles.
 */
export function alignHtfTrend(ltf, ltfMs, htf, htfMs) {
  const out = new Array(ltf.length).fill(null);
  if (!htf?.length) return out;
  const e = ema(htf.map((c) => c.close), 50);
  let j = -1;
  for (let i = 0; i < ltf.length; i++) {
    const closeT = ltf[i].time * 1000 + ltfMs;
    while (j + 1 < htf.length && htf[j + 1].time * 1000 + htfMs <= closeT) j++;
    if (j < 3 || e[j] == null || e[j - 3] == null) continue;
    const c = htf[j].close;
    out[i] = c > e[j] && e[j] > e[j - 3] ? 'up' : c < e[j] && e[j] < e[j - 3] ? 'down' : 'flat';
  }
  return out;
}

function scoreBar(candles, ind, i, s) {
  const c = candles[i];
  const f = ind.emaFast, sl = ind.emaSlow, tr = ind.emaTrend, r = ind.rsi, h = ind.macd.hist, bb = ind.bb;
  const L = { score: 0, reasons: [], blocked: [] }, S = { score: 0, reasons: [], blocked: [] };
  const add = (o, pts, why) => { o.score += pts; o.reasons.push(why); };
  if ([f[i], sl[i], r[i], r[i - 1], h[i], h[i - 1]].some((v) => v == null)) return { long: L, short: S };

  // 1. EMA cross within last 3 candles (30) or alignment (15)
  let crossUp = false, crossDown = false;
  for (let k = i; k > i - 3 && k > 0; k--) {
    if (f[k - 1] != null && sl[k - 1] != null) {
      if (f[k - 1] <= sl[k - 1] && f[k] > sl[k]) crossUp = true;
      if (f[k - 1] >= sl[k - 1] && f[k] < sl[k]) crossDown = true;
    }
  }
  if (crossUp) add(L, 30, `EMA ${s.ema_fast} crossed above EMA ${s.ema_slow}`);
  else if (f[i] > sl[i]) add(L, 15, `EMA ${s.ema_fast} above EMA ${s.ema_slow}`);
  if (crossDown) add(S, 30, `EMA ${s.ema_fast} crossed below EMA ${s.ema_slow}`);
  else if (f[i] < sl[i]) add(S, 15, `EMA ${s.ema_fast} below EMA ${s.ema_slow}`);

  // 2. RSI momentum
  if (r[i - 1] < s.rsi_oversold && r[i] >= s.rsi_oversold) add(L, 25, `RSI bounced out of oversold (${r[i].toFixed(0)})`);
  else if (r[i] > 50 && r[i] < s.rsi_overbought && r[i] > r[i - 1]) add(L, 15, `RSI rising (${r[i].toFixed(0)})`);
  if (r[i - 1] > s.rsi_overbought && r[i] <= s.rsi_overbought) add(S, 25, `RSI dropped out of overbought (${r[i].toFixed(0)})`);
  else if (r[i] < 50 && r[i] > s.rsi_oversold && r[i] < r[i - 1]) add(S, 15, `RSI falling (${r[i].toFixed(0)})`);
  if (r[i] >= s.rsi_overbought) { L.score -= 15; L.reasons.push('RSI overbought — chasing risk'); }
  if (r[i] <= s.rsi_oversold) { S.score -= 15; S.reasons.push('RSI oversold — chasing risk'); }

  // 3. MACD histogram
  if (h[i - 1] <= 0 && h[i] > 0) add(L, 25, 'MACD histogram flipped positive');
  else if (h[i] > 0 && h[i] > h[i - 1]) add(L, 10, 'MACD momentum building');
  if (h[i - 1] >= 0 && h[i] < 0) add(S, 25, 'MACD histogram flipped negative');
  else if (h[i] < 0 && h[i] < h[i - 1]) add(S, 10, 'MACD momentum weakening');

  // 4. Bollinger tag
  if (bb.lower[i] != null) {
    if (c.low <= bb.lower[i]) add(L, 10, 'Tagged lower Bollinger Band');
    if (c.high >= bb.upper[i]) add(S, 10, 'Tagged upper Bollinger Band');
  }

  // 5. Trend on this timeframe (EMA 200)
  const classic = s.engine === 'classic';
  if (tr[i] != null) {
    if (c.close > tr[i]) add(L, classic ? 20 : 15, `Price above EMA ${s.ema_trend}`);
    else add(S, classic ? 20 : 15, `Price below EMA ${s.ema_trend}`);
  }
  if (classic) { // original strategy: no HTF / ADX / volume filters
    L.score = Math.max(0, Math.min(100, L.score)); S.score = Math.max(0, Math.min(100, S.score));
    return { long: L, short: S };
  }

  // 6. Higher-timeframe alignment (independent of this timeframe's momentum)
  const ht = ind.htf?.[i];
  if (ht === 'up') { add(L, 15, 'Higher timeframe trend up'); if (s.htf_filter) S.blocked.push('Higher timeframe trend is up'); }
  else if (ht === 'down') { add(S, 15, 'Higher timeframe trend down'); if (s.htf_filter) L.blocked.push('Higher timeframe trend is down'); }
  else if (ht === 'flat' && s.htf_filter) { L.blocked.push('Higher timeframe has no clear trend'); S.blocked.push('Higher timeframe has no clear trend'); }

  // 7. Regime: ADX trend strength
  const ax = ind.adx[i];
  if (ax != null) {
    if (ax >= s.adx_min) { add(L, 10, `Trending market (ADX ${ax.toFixed(0)})`); add(S, 10, `Trending market (ADX ${ax.toFixed(0)})`); }
    else if (s.adx_min > 0) { const why = `Ranging market (ADX ${ax.toFixed(0)} < ${s.adx_min})`; L.blocked.push(why); S.blocked.push(why); }
  }

  // 8. Volume participation
  const va = ind.volSma[i];
  if (s.volume_filter && va > 0 && c.volume > 0) {
    if (c.volume >= va * 1.2) { const why = `Volume ${(c.volume / va).toFixed(1)}× average`; add(L, 10, why); add(S, 10, why); }
    else if (c.volume < va * 0.8) { const why = 'Low volume — weak participation'; L.score -= 10; S.score -= 10; L.reasons.push(why); S.reasons.push(why); }
  }

  L.score = Math.max(0, Math.min(100, L.score));
  S.score = Math.max(0, Math.min(100, S.score));
  return { long: L, short: S };
}

/** Entry / stop / targets for a side at candle i. */
export function buildPlan(side, candles, ind, i, s) {
  s = withDefaults(s);
  const c = candles[i], a = ind.atr[i];
  if (!a) return null;
  const dir = side === 'long' ? 1 : -1;
  if (s.engine === 'classic') { // original: limit 0.25 ATR from close, stop 1.5 ATR, full exit at reward_risk
    const limit = c.close - dir * a * s.limit_offset_atr, dist = a * s.atr_sl_mult;
    return { side, trigger_price: limit + dir * a * 0.1, limit_price: limit, stop_loss: limit - dir * dist, tp1: null,
      take_profit: limit + dir * dist * s.reward_risk, risk_per_unit: dist, atr: a, entry_why: `${s.limit_offset_atr} ATR pullback`, close: c.close };
  }
  // Entry: pullback to EMA21 when it is a sensible distance away, else a small ATR offset
  const e21 = ind.emaSlow[i];
  const gap = e21 != null ? (c.close - e21) * dir : null; // positive = EMA is on the "dip" side
  let limit, entryWhy;
  if (gap != null && gap >= 0.1 * a && gap <= 1.0 * a) { limit = e21; entryWhy = `Pullback to EMA ${s.ema_slow}`; }
  else { limit = c.close - dir * a * s.limit_offset_atr; entryWhy = `${s.limit_offset_atr} ATR pullback`; }
  const trigger = limit + dir * a * 0.1;
  // Stop: beyond recent swing structure + buffer, clamped to a sane ATR range
  let dist;
  if (s.swing_lookback > 0) {
    const swing = side === 'long' ? lowest(candles, i, s.swing_lookback) - 0.2 * a : highest(candles, i, s.swing_lookback) + 0.2 * a;
    dist = (limit - swing) * dir;
  } else dist = a * s.atr_sl_mult;
  dist = Math.min(3 * a, Math.max(0.75 * a, dist));
  const stop = limit - dir * dist;
  return {
    side, trigger_price: trigger, limit_price: limit, stop_loss: stop,
    tp1: limit + dir * dist * s.tp1_r, take_profit: limit + dir * dist * s.reward_risk,
    risk_per_unit: dist, atr: a, entry_why: entryWhy, close: c.close,
  };
}

/**
 * Evaluate one closed candle. Returns a signal (possibly with `blocked` reasons when includeBlocked) or null.
 */
export function evaluateBar(candles, ind, i, s = DEFAULT_STRATEGY, min = null, includeBlocked = false) {
  s = withDefaults(s);
  if (min == null) min = s.min_score;
  if (s.engine === 'v3') return evaluateV3(candles, ind, i, s, min);
  const { long, short } = scoreBar(candles, ind, i, s);
  if (long.score === short.score) return null;
  const [side, o] = long.score > short.score ? ['long', long] : ['short', short];
  if (o.score < min) return null;
  if (o.blocked.length && !includeBlocked) return null;
  const plan = buildPlan(side, candles, ind, i, s);
  if (!plan) return null;
  return {
    ...plan, confidence: Math.round(o.score), reasons: [plan.entry_why, ...o.reasons], blocked: o.blocked,
    candle_time: candles[i].time, index: i, htf_trend: ind.htf?.[i] ?? null, adx: ind.adx[i],
  };
}

/* =====================================================================
 * v3 — "4H Trend Rider" (researched on 2017–2026 Binance data, 10 coins, Bitunix fees)
 *  Higher-timeframe (1D) trend must agree. Two setups:
 *   • Breakout-retest (long & short): close beyond the 20-candle high/low and EMA200 → limit at the broken level ±0.1 ATR,
 *     stop 2 ATR, ATR trailing stop (3.5×) from entry.
 *   • Trend pullback (long only): ADX ≥ 20, EMA50 > EMA200, previous candle dipped to EMA20, this candle closes above
 *     the previous high → limit at the candle midpoint, stop below the 5-candle low (≥1 ATR), trail 3.5× ATR after +1R.
 *  No fixed target — winners run until the trailing stop. Time stop 120 candles. One position per coin.
 *  Score = 70 + volume (≥1.5× avg) +10 + ADX ≥ 30 +10 + close in the top/bottom 25% of the candle +10.
 * ===================================================================== */
export const V3 = { N: 20, stopAtr: 2, trail: 3.5, adx: 20, maxBars: 120 };

function evaluateV3(c, I, i, s, min) {
  const a = I.atr[i];
  if (!a || i < 210 || I.emaTrend[i] == null || I.e50[i] == null) return null;
  const x = c[i], pr = c[i - 1], ht = I.htf?.[i] ?? null;
  let g = null;
  // Trend pullback — long only
  if (s.v3_pullbacks && I.adx[i] != null && I.adx[i] >= V3.adx && ht === 'up' && I.e50[i] > I.emaTrend[i] && x.close > I.emaTrend[i]
      && pr.low <= I.e20[i - 1] && x.close > pr.high && x.close > I.e20[i]) {
    const limit = (x.high + x.low) / 2, stop = Math.min(lowest(c, i, 5), limit - a) - 0.2 * a;
    g = { side: 'long', setup: 'pullback', limit, stop, trailFromR: 1, why: `Pullback to EMA 20 in a strong uptrend (ADX ${I.adx[i].toFixed(0)}), now resuming` };
  }
  // Breakout → retest
  if (!g && s.v3_breakouts && i > V3.N + 2) {
    const hh = highest(c, i - 1, V3.N), ll = lowest(c, i - 1, V3.N);
    if (x.close > hh && ht === 'up' && x.close > I.emaTrend[i]) {
      const limit = hh + 0.1 * a; g = { side: 'long', setup: 'breakout', limit, stop: limit - V3.stopAtr * a, trailFromR: 0, why: `Breakout above the ${V3.N}-candle high — buy the retest` };
    } else if (s.v3_shorts && x.close < ll && ht === 'down' && x.close < I.emaTrend[i]) {
      const limit = ll - 0.1 * a; g = { side: 'short', setup: 'breakout', limit, stop: limit + V3.stopAtr * a, trailFromR: 0, why: `Breakdown below the ${V3.N}-candle low — sell the retest` };
    }
  }
  if (!g) return null;
  const dir = g.side === 'long' ? 1 : -1, rng = x.high - x.low || 1;
  const pos = dir === 1 ? (x.close - x.low) / rng : (x.high - x.close) / rng;
  let score = 70; const reasons = [g.why, `Daily trend ${ht}`, `Price ${dir === 1 ? 'above' : 'below'} EMA 200`];
  if (I.volSma[i] && x.volume >= 1.5 * I.volSma[i]) { score += 10; reasons.push(`Volume ${(x.volume / I.volSma[i]).toFixed(1)}× average`); }
  if (I.adx[i] >= 30) { score += 10; reasons.push(`Strong trend (ADX ${I.adx[i].toFixed(0)})`); }
  if (pos >= 0.75) { score += 10; reasons.push(`Closed near the candle ${dir === 1 ? 'high' : 'low'}`); }
  if (score < min) return null;
  const R = Math.abs(g.limit - g.stop);
  return {
    side: g.side, setup_type: g.setup, trigger_price: g.limit + dir * 0.1 * a, limit_price: g.limit, stop_loss: g.stop,
    tp1: null, take_profit: null, no_target: true, trail_mult: V3.trail, trail_from_r: g.trailFromR, max_bars: V3.maxBars,
    risk_per_unit: R, atr: a, entry_why: g.why, close: x.close,
    confidence: score, reasons, blocked: [], candle_time: x.time, index: i, htf_trend: ht, adx: I.adx[i],
  };
}

/** Scan history for tradable (non-blocked) signals; de-duplicates same-side repeats within 5 candles. */
export function scanSignals(candles, s = DEFAULT_STRATEGY, min = null, htf = null) {
  s = withDefaults(s);
  if (min == null) min = s.min_score;
  const ind = computeIndicators(candles, s);
  if (htf) ind.htf = htf;
  const out = [];
  let lastSide = null, lastIdx = -99;
  for (let i = 2; i < candles.length; i++) {
    const sig = evaluateBar(candles, ind, i, s, min);
    if (!sig) continue;
    if (s.engine !== 'v3' && sig.side === lastSide && i - lastIdx < 5) continue;
    out.push(sig); lastSide = sig.side; lastIdx = i;
  }
  return { ind, signals: out };
}

/** Position size from risk settings. */
export function positionSize({ accountSize, riskPct, entry, stop, leverage = 1 }) {
  const riskAmt = accountSize * (riskPct / 100);
  const perUnit = Math.abs(entry - stop);
  if (!perUnit) return { qty: 0, notional: 0, margin: 0, riskAmt };
  const qty = riskAmt / perUnit;
  const notional = qty * entry;
  return { qty, notional, margin: notional / leverage, riskAmt };
}

/* ---------------- Holding period ----------------
 * Rule of thumb: 12–24 candles to resolve, time stop at 48 candles.
 * When a backtest (or the recent window) has ≥5 closed trades, use their real holding time instead.
 */
export const HOLD_DEFAULT = { minBars: 12, maxBars: 24, stopBars: 48 };

/** Holding-time stats (in candles) from simulated/closed trades: [{bars}] */
export function holdStatsFromTrades(trades) {
  if (!trades?.length) return { samples: 0 };
  const bars = trades.map((t) => t.bars).sort((a, b) => a - b);
  const q = (p) => bars[Math.min(bars.length - 1, Math.floor(p * (bars.length - 1)))];
  const wins = trades.filter((t) => t.r > 0).length;
  return { samples: trades.length, winRate: Math.round((wins / trades.length) * 100), p25: q(0.25), median: q(0.5), p75: q(0.75), p90: q(0.9) };
}

export function holdingPlan(tfMsPerBar, stats) {
  const useHist = stats && stats.samples >= 5;
  const minBars = useHist ? Math.max(1, stats.p25) : HOLD_DEFAULT.minBars;
  const maxBars = useHist ? Math.max(minBars + 1, stats.p75) : HOLD_DEFAULT.maxBars;
  const stopBars = useHist ? Math.max(maxBars + 2, Math.ceil(stats.p90 * 1.25)) : HOLD_DEFAULT.stopBars;
  return {
    source: useHist ? 'history' : 'default',
    minBars, maxBars, stopBars,
    minMs: minBars * tfMsPerBar, maxMs: maxBars * tfMsPerBar, stopMs: stopBars * tfMsPerBar,
    stats: useHist ? stats : null,
  };
}

export function fmtDuration(ms) {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} min`;
  const h = m / 60;
  if (h < 48) return `${+h.toFixed(h < 10 ? 1 : 0)} h`;
  const d = h / 24;
  if (d < 14) return `${+d.toFixed(1)} days`;
  return `${+(d / 7).toFixed(1)} weeks`;
}
