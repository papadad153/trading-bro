import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulateTrade, metrics, gradeStrategy, calibrate, runBacktest } from '../src/lib/backtest.js';
import { withDefaults, alignHtfTrend } from '../src/lib/signals.js';
import { adx } from '../src/lib/indicators.js';

const s0 = withDefaults({ maker_fee_pct: 0, taker_fee_pct: 0, slippage_pct: 0, funding_pct_8h: 0 });
const bar = (t, o, h, l, c) => ({ time: t, open: o, high: h, low: l, close: c, volume: 1 });
const sig = { side: 'long', index: 0, limit_price: 100, stop_loss: 98, tp1: 102, take_profit: 104, risk_per_unit: 2, atr: 1, confidence: 70, candle_time: 0 };

test('stop hit before TP1 = -1R (no costs)', () => {
  const c = [bar(0, 101, 101, 100.5, 101), bar(1, 100.5, 100.8, 99.9, 100.2), bar(2, 100, 100.5, 97.5, 98)];
  const t = simulateTrade(c, sig, s0, 900e3);
  assert.equal(t.exitReason, 'stop'); assert.equal(+t.r.toFixed(6), -1);
});

test('same candle touching stop and TP1 counts as a stop (conservative)', () => {
  const c = [bar(0, 101, 101, 100.5, 101), bar(1, 100.5, 103, 97, 100)];
  assert.equal(simulateTrade(c, sig, s0, 900e3).exitReason, 'stop');
});

test('TP1 then breakeven = +0.5R; TP1 then trail captures more', () => {
  const be = [bar(0, 101, 101, 100.5, 101), bar(1, 100.5, 100.6, 99.9, 100.3), bar(2, 100.5, 102.2, 100.4, 102), bar(3, 101, 101, 99.5, 99.8)];
  const t1 = simulateTrade(be, sig, s0, 900e3);
  assert.equal(t1.exitReason, 'breakeven'); assert.equal(+t1.r.toFixed(6), 0.5);
  const run = [bar(0, 101, 101, 100.5, 101), bar(1, 100.5, 100.6, 99.9, 100.3), bar(2, 100.5, 102.2, 100.4, 102),
    bar(3, 102, 106, 101.9, 105.8), bar(4, 105.5, 105.6, 103, 103.2)];
  const t2 = simulateTrade(run, { ...sig, atr: 1 }, withDefaults({ ...s0, trail_atr_mult: 2.5 }), 900e3);
  assert.equal(t2.exitReason, 'trail');
  // 0.5 × 1R + 0.5 × (103.5 − 100)/2 = 0.5 + 0.875
  assert.equal(+t2.r.toFixed(4), 1.375);
});

test('costs reduce R', () => {
  const c = [bar(0, 101, 101, 100.5, 101), bar(1, 100.5, 100.8, 99.9, 100.2), bar(2, 100, 100.5, 97.5, 98)];
  const t = simulateTrade(c, sig, withDefaults({}), 900e3);
  assert.ok(t.r < -1 && t.costR > 0);
});

test('unfilled limit returns null', () => {
  const c = [bar(0, 101, 101, 100.5, 101), ...[1, 2, 3, 4, 5].map((i) => bar(i, 101, 102, 100.5, 101.5))];
  assert.equal(simulateTrade(c, sig, s0, 900e3), null);
});

test('metrics, grading and calibration', () => {
  const trades = Array.from({ length: 120 }, (_, i) => ({ r: i % 5 < 2 ? 1.8 : -0.6, score: 60 + (i % 40), bars: 10, costR: 0.05, mae: -0.5, mfe: 1, exitReason: 'trail', entryTime: i * 3600, exitTime: i * 3600 + 1800 }));
  const m = metrics(trades, 0.5);
  assert.equal(m.n, 120); assert.ok(m.expectancy > 0.3); assert.ok(m.profitFactor > 1.8);
  const g = gradeStrategy(m, metrics(trades.slice(84), 0.5));
  assert.equal(g.grade, 'S');
  const bad = metrics(trades.map((t) => ({ ...t, r: -t.r })), 1);
  assert.equal(gradeStrategy(bad, null).grade, 'F');
  assert.equal(calibrate(trades, 60).length, 4);
  const c70 = calibrate(trades, 70);
  assert.deepEqual(c70.map((b) => [b.lo, b.hi]), [[70, 79], [80, 89], [90, 100]]);
  assert.equal(calibrate(trades, 75)[0].lo, 75);
});

test('HTF alignment never uses an unclosed higher-timeframe candle', () => {
  const htf = Array.from({ length: 80 }, (_, i) => bar(i * 4 * 3600, 100 + i, 101 + i, 99 + i, 100.5 + i));
  const ltf = Array.from({ length: 80 * 4 }, (_, i) => bar(i * 3600, 100, 101, 99, 100));
  const al = alignHtfTrend(ltf, 3600e3, htf, 4 * 3600e3);
  // LTF candle index 4*60+2 closes inside HTF candle 60 (not closed) → uses HTF 59
  assert.equal(al[4 * 60 + 2], 'up');
  assert.equal(al[0], null);
});

test('ADX high in a trend, lower in chop; full backtest runs', () => {
  const trend = Array.from({ length: 120 }, (_, i) => bar(i, 100 + i, 101 + i, 99.5 + i, 100.8 + i));
  const chop = Array.from({ length: 120 }, (_, i) => bar(i, 100, 101 + (i % 2), 99 - (i % 2), 100 + (i % 2 ? 0.5 : -0.5)));
  assert.ok(adx(trend).at(-1) > 40); assert.ok(adx(chop).at(-1) < 20);
  let p = 100; const series = Array.from({ length: 1500 }, (_, i) => { const o = p; p = p * (1 + Math.sin(i / 40) * 0.004 + Math.sin(i * 1.7) * 0.003); return { time: i * 900, open: o, high: Math.max(o, p) * 1.002, low: Math.min(o, p) * 0.998, close: p, volume: 100 + (i % 7) * 20 }; });
  const r = runBacktest({ candles: series, ltfMs: 900e3, strategy: {} });
  assert.ok(Array.isArray(r.trades));
  for (const t of r.trades) assert.ok(Number.isFinite(t.r));
});

import { computeIndicators, buildPlan } from '../src/lib/signals.js';
test('classic engine: ATR stop, full exit at 2R target, no TP1', () => {
  const c = Array.from({ length: 60 }, (_, i) => bar(i, 100 + i * 0.1, 101 + i * 0.1, 99 + i * 0.1, 100.05 + i * 0.1));
  const ind = computeIndicators(c, { engine: 'classic' });
  const p = buildPlan('long', c, ind, 59, { engine: 'classic' });
  assert.equal(p.tp1, null);
  assert.ok(Math.abs((p.limit_price - p.stop_loss) - 1.5 * p.atr) < 1e-9);
  assert.ok(Math.abs((p.take_profit - p.limit_price) - 2 * 1.5 * p.atr) < 1e-9);
  const s = withDefaults({ engine: 'classic', maker_fee_pct: 0, taker_fee_pct: 0, slippage_pct: 0, funding_pct_8h: 0 });
  const sg = { side: 'long', index: 0, limit_price: 100, stop_loss: 98, tp1: null, take_profit: 104, risk_per_unit: 2, atr: 1, confidence: 70, candle_time: 0 };
  const run = [bar(0, 101, 101, 100.5, 101), bar(1, 100.5, 100.6, 99.9, 100.3), bar(2, 101, 104.5, 100.8, 104)];
  const t = simulateTrade(run, sg, s, 900e3);
  assert.equal(t.exitReason, 'target'); assert.equal(+t.r.toFixed(6), 2);
});

test('min_score 70 filters out lower-scoring signals', () => {
  let p = 100; const series = Array.from({ length: 1500 }, (_, i) => { const o = p; p = p * (1 + Math.sin(i / 40) * 0.004 + Math.sin(i * 1.7) * 0.003); return { time: i * 900, open: o, high: Math.max(o, p) * 1.002, low: Math.min(o, p) * 0.998, close: p, volume: 100 + (i % 7) * 20 }; });
  const t60 = runBacktest({ candles: series, ltfMs: 900e3, strategy: { min_score: 60, adx_min: 0, htf_filter: false } }).trades;
  const t70 = runBacktest({ candles: series, ltfMs: 900e3, strategy: { adx_min: 0, htf_filter: false } }).trades; // default 70
  assert.ok(t70.every((t) => t.score >= 70));
  assert.ok(t60.some((t) => t.score < 70));
});
