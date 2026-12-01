import { ema, rsi, macd, bollinger, atr } from './indicators.js';

export const DEFAULT_STRATEGY = {
  ema_fast: 9, ema_slow: 21, ema_trend: 200,
  rsi_period: 14, rsi_overbought: 70, rsi_oversold: 30,
  atr_period: 14, atr_sl_mult: 1.5, reward_risk: 2.0, limit_offset_atr: 0.25,
};

export const MIN_CONFIDENCE = 60;

export function computeIndicators(candles, s = DEFAULT_STRATEGY) {
  const closes = candles.map((c) => c.close);
  return {
    emaFast: ema(closes, s.ema_fast),
    emaSlow: ema(closes, s.ema_slow),
    emaTrend: ema(closes, s.ema_trend),
    rsi: rsi(closes, s.rsi_period),
    macd: macd(closes),
    bb: bollinger(closes),
    atr: atr(candles, s.atr_period),
  };
}

/**
 * Score bar i for long and short. Returns { long: {score, reasons}, short: {...} }.
 * Each rule adds points; max 100.
 */
function scoreBar(candles, ind, i, s) {
  const c = candles[i];
  const f = ind.emaFast, sl = ind.emaSlow, tr = ind.emaTrend, r = ind.rsi, h = ind.macd.hist, bb = ind.bb;
  const L = { score: 0, reasons: [] }, S = { score: 0, reasons: [] };
  const add = (o, pts, why) => { o.score += pts; o.reasons.push(why); };
  if ([f[i], sl[i], r[i], r[i - 1], h[i], h[i - 1]].some((v) => v == null)) return { long: L, short: S };

  // 1. EMA cross within last 3 bars (30) or alignment (15)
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

  // 2. Trend filter (20)
  if (tr[i] != null) {
    if (c.close > tr[i]) add(L, 20, `Price above EMA ${s.ema_trend} (uptrend)`);
    else add(S, 20, `Price below EMA ${s.ema_trend} (downtrend)`);
  }

  // 3. RSI momentum (25)
  if (r[i - 1] < s.rsi_oversold && r[i] >= s.rsi_oversold) add(L, 25, `RSI bounced out of oversold (${r[i].toFixed(0)})`);
  else if (r[i] > 50 && r[i] < s.rsi_overbought && r[i] > r[i - 1]) add(L, 15, `RSI rising (${r[i].toFixed(0)})`);
  if (r[i - 1] > s.rsi_overbought && r[i] <= s.rsi_overbought) add(S, 25, `RSI dropped out of overbought (${r[i].toFixed(0)})`);
  else if (r[i] < 50 && r[i] > s.rsi_oversold && r[i] < r[i - 1]) add(S, 15, `RSI falling (${r[i].toFixed(0)})`);
  if (r[i] >= s.rsi_overbought) { L.score -= 15; L.reasons.push('RSI overbought — chasing risk'); }
  if (r[i] <= s.rsi_oversold) { S.score -= 15; S.reasons.push('RSI oversold — chasing risk'); }

  // 4. MACD histogram (25)
  if (h[i - 1] <= 0 && h[i] > 0) add(L, 25, 'MACD histogram flipped positive');
  else if (h[i] > 0 && h[i] > h[i - 1]) add(L, 10, 'MACD momentum building');
  if (h[i - 1] >= 0 && h[i] < 0) add(S, 25, 'MACD histogram flipped negative');
  else if (h[i] < 0 && h[i] < h[i - 1]) add(S, 10, 'MACD momentum weakening');

  // 5. Bollinger context (bonus/penalty)
  if (bb.lower[i] != null) {
    if (c.low <= bb.lower[i]) add(L, 10, 'Tagged lower Bollinger Band');
    if (c.high >= bb.upper[i]) add(S, 10, 'Tagged upper Bollinger Band');
  }
  L.score = Math.max(0, Math.min(100, L.score));
  S.score = Math.max(0, Math.min(100, S.score));
  return { long: L, short: S };
}

function buildSignal(side, candles, ind, i, s, score, reasons) {
  const c = candles[i];
  const a = ind.atr[i];
  if (!a) return null;
  const off = a * s.limit_offset_atr;
  const limit = side === 'long' ? c.close - off : c.close + off; // buy the dip / sell the rip
  // Trigger arms the limit order just before price reaches it (0.1 × ATR ahead of the limit).
  const trigger = side === 'long' ? limit + a * 0.1 : limit - a * 0.1;
  const risk = a * s.atr_sl_mult;
  const stop = side === 'long' ? limit - risk : limit + risk;
  const tp = side === 'long' ? limit + risk * s.reward_risk : limit - risk * s.reward_risk;
  return {
    side, trigger_price: trigger, limit_price: limit, stop_loss: stop, take_profit: tp,
    confidence: Math.round(score), reasons, candle_time: c.time, index: i, close: c.close,
  };
}

/** Evaluate one closed bar; returns a signal or null. */
export function evaluateBar(candles, ind, i, s = DEFAULT_STRATEGY, min = MIN_CONFIDENCE) {
  const { long, short } = scoreBar(candles, ind, i, s);
  const best = long.score >= short.score ? ['long', long] : ['short', short];
  if (best[1].score < min || long.score === short.score) return null;
  return buildSignal(best[0], candles, ind, i, s, best[1].score, best[1].reasons);
}

/** Scan history; de-duplicates consecutive same-side signals. */
export function scanSignals(candles, s = DEFAULT_STRATEGY, min = MIN_CONFIDENCE) {
  const ind = computeIndicators(candles, s);
  const out = [];
  let lastSide = null, lastIdx = -99;
  for (let i = 2; i < candles.length; i++) {
    const sig = evaluateBar(candles, ind, i, s, min);
    if (!sig) continue;
    if (sig.side === lastSide && i - lastIdx < 5) continue;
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
