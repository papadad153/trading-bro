import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fvg, nearestFvg } from '../src/lib/indicators.js';
const b = (t, o, h, l, c) => ({ time: t, open: o, high: h, low: l, close: c, volume: 1 });

test('detects bullish and bearish FVGs with correct zone bounds', () => {
  const c = [b(0, 100, 101, 99, 100.5), b(1, 100.5, 104, 100.4, 103.8), b(2, 103.8, 105, 102, 104.5), // bull gap 101–102
    b(3, 104.5, 104.6, 103, 103.2), b(4, 103.2, 103.3, 99.5, 99.8), b(5, 99.8, 100.1, 98, 98.5)]; // bear gap 100.1–103
  const z = fvg(c, { minAtr: 0, atrValues: c.map(() => 1) });
  const bull = z.find((x) => x.type === 'bull'), bear = z.find((x) => x.type === 'bear');
  assert.deepEqual([bull.bottom, bull.top], [101, 102]); assert.equal(bull.startTime, 1);
  assert.deepEqual([bear.bottom, bear.top], [100.1, 103]);
});

test('mitigation: partial when price enters, filled when it trades through', () => {
  const c = [b(0, 100, 101, 99, 100.5), b(1, 100.5, 104, 100.4, 103.8), b(2, 103.8, 105, 102, 104.5),
    b(3, 104.5, 104.8, 101.6, 104), b(4, 104, 104.2, 100.5, 101)];
  const z = fvg(c, { minAtr: 0, atrValues: c.map(() => 1) }).find((x) => x.type === 'bull');
  assert.equal(z.status, 'filled'); assert.equal(z.touchedTime, 3); assert.equal(z.filledTime, 4);
});

test('minimum size filter and nearest lookup', () => {
  const c = [b(0, 100, 100.01, 99.9, 100), b(1, 100, 100.2, 100, 100.1), b(2, 100.1, 100.3, 100.02, 100.2)];
  assert.equal(fvg(c, { minAtr: 0.5, atrValues: c.map(() => 1) }).length, 0); // 0.01 gap < 0.5 ATR
  const zones = [{ type: 'bull', top: 95, bottom: 94, status: 'open' }, { type: 'bull', top: 98, bottom: 97, status: 'partial' },
    { type: 'bear', top: 106, bottom: 105, status: 'open' }, { type: 'bull', top: 99, bottom: 98.5, status: 'filled' }];
  const n = nearestFvg(zones, 100);
  assert.equal(n.bull.top, 98); assert.equal(n.bear.bottom, 105);
});
