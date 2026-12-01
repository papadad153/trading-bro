import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ema, rsi, sma, atr, macd } from '../src/lib/indicators.js';
import { scanSignals, positionSize, DEFAULT_STRATEGY } from '../src/lib/signals.js';

const series = (n, f) => Array.from({ length: n }, (_, i) => f(i));
function candlesFrom(closes) {
  return closes.map((c, i) => ({ time: 1700000000 + i * 900, open: i ? closes[i - 1] : c, high: Math.max(c, i ? closes[i - 1] : c) + 0.5, low: Math.min(c, i ? closes[i - 1] : c) - 0.5, close: c, volume: 100 }));
}

test('sma/ema basics', () => {
  assert.deepEqual(sma([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5]);
  const e = ema(series(50, () => 10), 9);
  assert.equal(e[49], 10);
});

test('rsi bounds', () => {
  const up = rsi(series(40, (i) => i), 14);
  assert.equal(up[39], 100);
  const r = rsi(series(100, (i) => 100 + Math.sin(i / 3) * 5), 14).filter((v) => v != null);
  assert.ok(r.every((v) => v >= 0 && v <= 100));
});

test('atr positive, macd aligned', () => {
  const c = candlesFrom(series(60, (i) => 100 + i));
  const a = atr(c, 14);
  assert.ok(a[59] > 0);
  const m = macd(c.map((x) => x.close));
  assert.equal(m.hist.length, 60);
});

test('scanSignals finds a long after a V reversal in an uptrend and sets valid levels', () => {
  // long uptrend, a dip, then recovery
  const closes = [
    ...series(250, (i) => 100 + i * 0.5),
    ...series(15, (i) => 225 - i * 1.5),
    ...series(25, (i) => 202 + i * 1.6),
  ];
  const { signals } = scanSignals(candlesFrom(closes), DEFAULT_STRATEGY);
  assert.ok(signals.length > 0, 'expected signals');
  const longs = signals.filter((s) => s.side === 'long' && s.index > 265);
  assert.ok(longs.length > 0, 'expected a long on recovery');
  for (const s of signals) {
    if (s.side === 'long') { assert.ok(s.stop_loss < s.limit_price && s.limit_price < s.take_profit); assert.ok(s.limit_price <= s.close); }
    else { assert.ok(s.stop_loss > s.limit_price && s.limit_price > s.take_profit); assert.ok(s.limit_price >= s.close); }
    assert.ok(s.confidence >= 60 && s.confidence <= 100);
  }
});

test('position size respects risk', () => {
  const p = positionSize({ accountSize: 1000, riskPct: 1, entry: 100, stop: 98, leverage: 5 });
  assert.equal(p.riskAmt, 10);
  assert.equal(p.qty, 5);
  assert.equal(p.margin, 100);
});

test('trigger sits between price and limit', () => {
  const closes = [...Array.from({length:250},(_, i)=>100+i*0.5), ...Array.from({length:15},(_, i)=>225-i*1.5), ...Array.from({length:25},(_, i)=>202+i*1.6)];
  const c = closes.map((x,i)=>({time:i,open:i?closes[i-1]:x,high:Math.max(x,i?closes[i-1]:x)+0.5,low:Math.min(x,i?closes[i-1]:x)-0.5,close:x,volume:1}));
  for (const s of scanSignals(c).signals) {
    if (s.side === 'long') assert.ok(s.trigger_price > s.limit_price);
    else assert.ok(s.trigger_price < s.limit_price);
  }
});

import { holdingPlan, holdStats, fmtDuration } from '../src/lib/signals.js';
test('holding plan defaults scale with timeframe', () => {
  const h = holdingPlan(3600e3, { samples: 0 });
  assert.equal(h.source, 'default');
  assert.equal(fmtDuration(h.minMs), '12 h'); assert.equal(fmtDuration(h.maxMs), '24 h'); assert.equal(fmtDuration(h.stopMs), '2 days');
  const s = holdingPlan(900e3, { samples: 8, p25: 4, median: 7, p75: 10, p90: 16, winRate: 50 });
  assert.equal(s.source, 'history'); assert.ok(s.stopBars >= 20);
});
