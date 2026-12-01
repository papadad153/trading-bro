import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeIndicators, evaluateBar, withDefaults, alignHtfTrend } from '../src/lib/signals.js';
import { simulateTrade, runBacktest } from '../src/lib/backtest.js';
import { manageStep } from '../src/lib/risk.js';

const bar = (t, o, h, l, c, v = 100) => ({ time: t, open: o, high: h, low: l, close: c, volume: v });

test('v3 breakout signal: limit at broken level, 2 ATR stop, no fixed target, trailing exit', () => {
  // long uptrend with a pause then a breakout
  const c = [];
  let p = 100;
  for (let i = 0; i < 300; i++) { const o = p; p = i < 280 ? p * 1.003 : i < 295 ? p * (i % 2 ? 1.001 : 0.999) : p * 1.012; c.push(bar(i * 14400, o, Math.max(o, p) * 1.002, Math.min(o, p) * 0.998, p, i >= 295 ? 400 : 100)); }
  const s = withDefaults({ engine: 'v3' });
  const ind = computeIndicators(c, s);
  const d = []; for (let i = 0; i < 60; i++) d.push(bar(i * 86400, 50 + i, 51 + i, 49 + i, 50.5 + i));
  ind.htf = c.map(() => 'up');
  let sig = null;
  for (let i = 290; i < c.length && !sig; i++) sig = evaluateBar(c, ind, i, s);
  assert.ok(sig, 'expected a v3 signal');
  assert.equal(sig.take_profit, null); assert.equal(sig.tp1, null); assert.equal(sig.no_target, true);
  assert.equal(sig.trail_mult, 3.5);
  assert.ok(sig.confidence >= 70);
  if (sig.setup_type === 'breakout') assert.ok(Math.abs(Math.abs(sig.limit_price - sig.stop_loss) - 2 * sig.atr) < 1e-9);
});

test('v3 simulate: trailing stop locks profit, no target exit', () => {
  const s = withDefaults({ engine: 'v3', maker_fee_pct: 0, taker_fee_pct: 0, slippage_pct: 0, funding_pct_8h: 0 });
  const sig = { side: 'long', index: 0, limit_price: 100, stop_loss: 98, tp1: null, take_profit: null, risk_per_unit: 2, atr: 1, trail_mult: 3.5, trail_from_r: 0, max_bars: 120, confidence: 80, candle_time: 0 };
  const run = [bar(0, 101, 101, 100.5, 101), bar(1, 100.5, 100.6, 99.9, 100.3), bar(2, 101, 110, 100.8, 109), bar(3, 109, 109.5, 106, 106.2)];
  const t = simulateTrade(run, sig, s, 14400e3);
  assert.equal(t.exitReason, 'trail');
  assert.equal(+t.r.toFixed(4), +((106.5 - 100) / 2).toFixed(4)); // trail = 110 − 3.5
});

test('v3 live management: trails from entry and closes with reason trail', () => {
  const st = { maker_fee_pct: 0, taker_fee_pct: 0 };
  let s = { stage: 'in_position', side: 'long', limit_price: 100, stop_loss: 98, initial_stop: 98, tp1: null, take_profit: null, quantity: 1, atr_at_entry: 1, trail_mult: 3.5, trail_from_r: 0, peak_price: 100 };
  const step = (px) => { const r = manageStep(s, px, st); if (r) s = { ...s, ...r.patch }; return r; };
  step(103); assert.ok(Math.abs(s.stop_loss - 99.5) < 1e-9); // 103 − 3.5
  step(108); assert.ok(Math.abs(s.stop_loss - 104.5) < 1e-9);
  const fin = step(104.4);
  assert.equal(fin.events[0].reason, 'trail'); assert.equal(s.r_multiple, 2.25); // (104.5−100)/2
});

test('pullback trails only after +1R', () => {
  let s = { stage: 'in_position', side: 'long', limit_price: 100, stop_loss: 98, initial_stop: 98, tp1: null, take_profit: null, quantity: 1, atr_at_entry: 1, trail_mult: 3.5, trail_from_r: 1, peak_price: 100 };
  const r = manageStep(s, 101.5, {}); if (r) s = { ...s, ...r.patch };
  assert.equal(s.stop_loss, 98); // +0.75R → not yet
  const r2 = manageStep(s, 106, {}); s = { ...s, ...r2.patch };
  assert.equal(s.stop_loss, 102.5);
});
