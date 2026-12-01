import { withDefaults, computeIndicators, evaluateBar, alignHtfTrend, HOLD_DEFAULT } from './signals.js';

/* =====================================================================
 * Backtester — simulates exactly what the live app tells you to do:
 *   limit order valid 4 candles → fill → TP1 (partial, stop to breakeven) → ATR trailing stop → time stop.
 * Conservative assumptions:
 *   - if a candle touches both stop and target, the STOP is assumed hit first
 *   - limit entries & TP1 pay maker fee; stop / trail / time exits pay taker fee + slippage
 *   - funding is charged against you for every 8h held
 *   - signals are evaluated on CLOSED candles only; HTF trend uses only closed HTF candles (no lookahead)
 * Results are in R (multiples of the risk taken), so they are independent of account size.
 * ===================================================================== */

const ORDER_VALID_BARS = 4;

/** Simulate one signal. Returns a trade or null (order never filled). */
export function simulateTrade(candles, sig, s, ltfMs, maxHoldBars = HOLD_DEFAULT.stopBars) {
  const dir = sig.side === 'long' ? 1 : -1;
  const L = sig.limit_price, R = sig.risk_per_unit;
  if (!(R > 0)) return null;
  const fee = (p) => p / 100;
  const slip = fee(s.slippage_pct);
  // 1) fill
  let fill = -1, entry = L;
  for (let k = sig.index + 1; k <= Math.min(candles.length - 1, sig.index + ORDER_VALID_BARS); k++) {
    const c = candles[k];
    if (dir === 1 ? c.low <= L : c.high >= L) {
      fill = k;
      entry = dir === 1 ? Math.min(L, c.open) : Math.max(L, c.open); // gap through the limit fills at the open (better)
      break;
    }
  }
  if (fill < 0) return null;

  let stop = sig.stop_loss, tp1Hit = false, peak = entry, remaining = 1, trailed = false;
  const maxBars = sig.max_bars ?? maxHoldBars;
  const tp1Frac = sig.tp1 ? s.tp1_pct / 100 : 0;
  let realized = 0, feesR = fee(s.maker_fee_pct) * entry / R; // entry maker fee, in R
  let mae = 0, mfe = 0, exitIdx = -1, exitReason = '', exitPrice = null;
  const atrE = sig.atr;

  for (let k = fill; k < candles.length; k++) {
    const c = candles[k];
    const adverse = dir === 1 ? c.low : c.high, favorable = dir === 1 ? c.high : c.low;
    mae = Math.min(mae, ((adverse - entry) * dir) / R);
    mfe = Math.max(mfe, ((favorable - entry) * dir) / R);

    // stop / trail (checked first = conservative)
    if (dir === 1 ? c.low <= stop : c.high >= stop) {
      const px = (dir === 1 ? Math.min(stop, c.open) : Math.max(stop, c.open)) * (1 - dir * slip);
      realized += remaining * ((px - entry) * dir) / R;
      feesR += remaining * fee(s.taker_fee_pct) * px / R;
      exitIdx = k; exitPrice = px; exitReason = tp1Hit ? (stop === entry ? 'breakeven' : 'trail') : trailed ? 'trail' : 'stop';
      remaining = 0; break;
    }
    // Fixed target, full exit (classic strategy — no TP1)
    if (!sig.tp1 && sig.take_profit && (dir === 1 ? c.high >= sig.take_profit : c.low <= sig.take_profit)) {
      realized += remaining * ((sig.take_profit - entry) * dir) / R;
      feesR += remaining * fee(s.maker_fee_pct) * sig.take_profit / R;
      exitIdx = k; exitPrice = sig.take_profit; exitReason = 'target'; remaining = 0; break;
    }
    // TP1 partial
    if (!tp1Hit && tp1Frac > 0 && (dir === 1 ? c.high >= sig.tp1 : c.low <= sig.tp1)) {
      realized += tp1Frac * ((sig.tp1 - entry) * dir) / R;
      feesR += tp1Frac * fee(s.maker_fee_pct) * sig.tp1 / R;
      remaining -= tp1Frac; tp1Hit = true; stop = entry; // breakeven
      if (remaining <= 1e-9) { exitIdx = k; exitPrice = sig.tp1; exitReason = 'tp1'; break; }
    }
    // update trailing stop from this candle's extreme — applies from the NEXT candle (no lookahead)
    peak = dir === 1 ? Math.max(peak, c.high) : Math.min(peak, c.low);
    if (tp1Hit) {
      const trail = peak - dir * s.trail_atr_mult * atrE;
      if ((trail - stop) * dir > 0) stop = trail;
    } else if (sig.trail_mult != null && ((peak - entry) * dir) / R >= (sig.trail_from_r ?? 0)) { // v3: trail from the start / after +1R
      const trail = peak - dir * sig.trail_mult * atrE;
      if ((trail - stop) * dir > 0) { stop = trail; trailed = true; }
    }
    // time stop
    if (k - fill + 1 >= maxBars) {
      const px = c.close * (1 - dir * slip);
      realized += remaining * ((px - entry) * dir) / R;
      feesR += remaining * fee(s.taker_fee_pct) * px / R;
      exitIdx = k; exitPrice = px; exitReason = 'time'; remaining = 0; break;
    }
  }
  if (exitIdx < 0) return null; // still open at end of data — excluded

  const bars = exitIdx - fill + 1;
  const hours = (bars * ltfMs) / 3600e3;
  const fundingR = (Math.floor(hours / 8) * fee(s.funding_pct_8h) * entry) / R;
  const r = realized - feesR - fundingR;
  return {
    side: sig.side, setup: sig.setup_type, score: sig.confidence, signalTime: sig.candle_time, entryTime: candles[fill].time, exitTime: candles[exitIdx].time,
    entry, exit: exitPrice, stop: sig.stop_loss, tp1: sig.tp1, r, grossR: realized, costR: feesR + fundingR,
    mae, mfe, bars, exitReason, tp1Hit,
  };
}

/** Run the full strategy over history. weekendFilter skips signals on Sat/Sun (UTC). */
export function runBacktest({ candles, htfCandles, ltfMs, htfMs, strategy, weekendFilter = false, minScore = null, maxHoldBars }) {
  const s = withDefaults(strategy);
  if (minScore == null) minScore = s.min_score;
  const ind = computeIndicators(candles, s);
  ind.htf = htfCandles?.length ? alignHtfTrend(candles, ltfMs, htfCandles, htfMs) : null;
  const warmup = Math.max(s.ema_trend, 60);
  const trades = [];
  let busyUntil = -1, lastSide = null, lastIdx = -99;
  for (let i = warmup; i < candles.length - 1; i++) {
    if (i <= busyUntil) continue; // one position at a time per symbol
    const sig = evaluateBar(candles, ind, i, s, minScore);
    if (!sig) continue;
    if (s.engine !== 'v3' && sig.side === lastSide && i - lastIdx < 5) continue; // v3 allows immediate re-entry (as researched)
    if (weekendFilter) { const d = new Date(candles[i].time * 1000).getUTCDay(); if (d === 0 || d === 6) continue; }
    lastSide = sig.side; lastIdx = i;
    const t = simulateTrade(candles, sig, s, ltfMs, maxHoldBars);
    if (!t) continue;
    trades.push(t);
    busyUntil = candles.findIndex((c) => c.time === t.exitTime);
  }
  return { trades, from: candles[warmup]?.time, to: candles[candles.length - 1]?.time };
}

/** Performance metrics from trades (R-based) + equity curve at a fixed risk % per trade. */
export function metrics(trades, riskPct = 1, spanSec = null) {
  const n = trades.length;
  if (!n) return { n: 0 };
  const rs = trades.map((t) => t.r);
  const wins = rs.filter((r) => r > 0), losses = rs.filter((r) => r <= 0);
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const mean = sum(rs) / n;
  const sd = Math.sqrt(sum(rs.map((r) => (r - mean) ** 2)) / Math.max(1, n - 1));
  const grossW = sum(wins), grossL = Math.abs(sum(losses));
  let eq = 1, peak = 1, maxDD = 0, ddR = 0, peakR = 0, cumR = 0, streak = 0, maxStreak = 0;
  const curve = [];
  for (const t of trades) {
    eq *= 1 + (riskPct / 100) * t.r;
    cumR += t.r;
    peak = Math.max(peak, eq); maxDD = Math.max(maxDD, (peak - eq) / peak);
    peakR = Math.max(peakR, cumR); ddR = Math.max(ddR, peakR - cumR);
    streak = t.r <= 0 ? streak + 1 : 0; maxStreak = Math.max(maxStreak, streak);
    curve.push({ time: t.exitTime, value: +((eq - 1) * 100).toFixed(3), r: +cumR.toFixed(3) });
  }
  const span = spanSec ?? (trades[n - 1].exitTime - trades[0].entryTime);
  const exits = {};
  trades.forEach((t) => { exits[t.exitReason] = (exits[t.exitReason] || 0) + 1; });
  return {
    n, winRate: Math.round((wins.length / n) * 100), expectancy: mean, totalR: sum(rs),
    avgWin: wins.length ? grossW / wins.length : 0, avgLoss: losses.length ? -grossL / losses.length : 0,
    profitFactor: grossL ? grossW / grossL : wins.length ? Infinity : 0,
    sqn: sd ? (Math.sqrt(Math.min(n, 100)) * mean) / sd : 0,
    returnPct: (eq - 1) * 100, maxDDPct: maxDD * 100, maxDDR: ddR, maxLosingStreak: maxStreak,
    avgBars: sum(trades.map((t) => t.bars)) / n, avgCostR: sum(trades.map((t) => t.costR)) / n,
    tradesPerWeek: span > 0 ? n / (span / (7 * 86400)) : null,
    avgMae: sum(trades.map((t) => t.mae)) / n, avgMfe: sum(trades.map((t) => t.mfe)) / n,
    exits, curve, riskPct,
  };
}

/** Score-band calibration: what each confidence band actually delivered. */
export function calibrate(trades, minScore = 70) {
  const bands = [];
  for (let lo = Math.floor(minScore / 10) * 10; lo < 100; lo += 10) bands.push([Math.max(lo, minScore), lo === 90 ? 100 : lo + 9]);
  return bands.map(([lo, hi]) => {
    const t = trades.filter((x) => x.score >= lo && x.score <= hi);
    const w = t.filter((x) => x.r > 0).length;
    return { lo, hi, n: t.length, winRate: t.length ? Math.round((w / t.length) * 100) : null, expR: t.length ? t.reduce((a, x) => a + x.r, 0) / t.length : null };
  });
}

/** Split trades chronologically into in-sample (first 70%) and out-of-sample (last 30%). */
export function splitIsOos(trades, frac = 0.7) {
  const k = Math.floor(trades.length * frac);
  return { is: trades.slice(0, k), oos: trades.slice(k) };
}

export const GRADE_RULES = [
  { grade: 'S', n: 100, exp: 0.3, pf: 1.8, dd: 15, oosExp: 0, oosPf: 1.3 },
  { grade: 'A', n: 60, exp: 0.2, pf: 1.5, dd: 20, oosExp: 0, oosPf: 1.1 },
  { grade: 'B', n: 30, exp: 0.1, pf: 1.25, dd: 25, oosExp: null, oosPf: null },
  { grade: 'C', n: 20, exp: 0, pf: 1.0, dd: 35, oosExp: null, oosPf: null },
];

/** Grade S–F with the checks that passed/failed against the next grade up. */
export function gradeStrategy(m, oos) {
  if (!m?.n) return { grade: '—', provisional: true, checks: [], note: 'No trades' };
  const check = (rule) => [
    { label: `≥ ${rule.n} trades`, ok: m.n >= rule.n, value: m.n },
    { label: `Expectancy ≥ ${rule.exp}R`, ok: m.expectancy >= rule.exp, value: `${m.expectancy.toFixed(2)}R` },
    { label: `Profit factor ≥ ${rule.pf}`, ok: m.profitFactor >= rule.pf, value: fmtPf(m.profitFactor) },
    { label: `Max drawdown ≤ ${rule.dd}%`, ok: m.maxDDPct <= rule.dd, value: `${m.maxDDPct.toFixed(1)}%` },
    ...(rule.oosExp != null ? [
      { label: `Out-of-sample expectancy > ${rule.oosExp}R`, ok: !!oos?.n && oos.expectancy > rule.oosExp, value: oos?.n ? `${oos.expectancy.toFixed(2)}R` : 'n/a' },
      { label: `Out-of-sample PF ≥ ${rule.oosPf}`, ok: !!oos?.n && oos.profitFactor >= rule.oosPf, value: oos?.n ? fmtPf(oos.profitFactor) : 'n/a' },
    ] : []),
  ];
  for (const rule of GRADE_RULES) {
    const checks = check(rule);
    if (checks.every((c) => c.ok)) {
      const idx = GRADE_RULES.indexOf(rule);
      return { grade: rule.grade, provisional: m.n < 30, checks: idx > 0 ? check(GRADE_RULES[idx - 1]) : checks, nextGrade: idx > 0 ? GRADE_RULES[idx - 1].grade : null };
    }
  }
  const grade = m.expectancy > -0.1 && m.profitFactor >= 0.9 ? 'D' : 'F';
  return { grade, provisional: m.n < 30, checks: check(GRADE_RULES[3]), nextGrade: 'C' };
}
export const fmtPf = (pf) => (pf === Infinity ? '∞' : pf.toFixed(2));
