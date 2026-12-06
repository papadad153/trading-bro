import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orderBlocks, nearestOb } from '../src/lib/indicators.js';
const b = (t, o, h, l, c) => ({ time: t, open: o, high: h, low: l, close: c, volume: 1 });

// Build: rise to a swing high (idx 5), pull back with a bearish candle (idx 8), then break above → bullish OB = idx 8
function series() {
  const c = [];
  const up = [100, 101, 102, 103, 104];               // 0-4
  up.forEach((p, i) => c.push(b(i, p, p + 0.5, p - 0.5, p + 0.3)));
  c.push(b(5, 104.3, 106, 104, 105.5));                // 5 swing high 106
  c.push(b(6, 105.5, 105.6, 104, 104.2));
  c.push(b(7, 104.2, 104.4, 103, 103.2));
  c.push(b(8, 103.2, 103.4, 101.5, 101.8));           // 8 last bearish candle, lowest low 101.5
  c.push(b(9, 101.8, 103, 101.7, 102.9));
  c.push(b(10, 102.9, 104, 102.8, 103.9));
  c.push(b(11, 103.9, 105, 103.8, 104.8));
  c.push(b(12, 104.8, 105.5, 104.6, 105.2));
  c.push(b(13, 105.2, 105.8, 105, 105.6));
  c.push(b(14, 105.6, 106.5, 105.5, 106.4));          // 14 closes above 106 → BOS
  c.push(b(15, 106.4, 107, 103.2, 106.8));            // 15 dips into OB (tested)
  c.push(b(16, 106.8, 107.5, 106.5, 107.2));
  return c;
}

test('bullish order block = last bearish candle before the break of structure', () => {
  const z = orderBlocks(series(), { swing: 3 }).filter((x) => x.type === 'bull');
  assert.equal(z.length, 1);
  assert.equal(z[0].startTime, 8); assert.deepEqual([z[0].bottom, z[0].top], [101.5, 103.4]);
  assert.equal(z[0].breakTime, 14); assert.equal(z[0].status, 'tested');
});

test('order block breaks when a candle closes through it', () => {
  const c = series(); c.push(b(17, 107.2, 107.3, 100, 101)); // closes below 101.5
  const z = orderBlocks(c, { swing: 3 }).find((x) => x.type === 'bull');
  assert.equal(z.status, 'broken'); assert.equal(z.brokenTime, 17);
  assert.equal(nearestOb([z], 105).bull, null);
});

test('bearish mirror', () => {
  const c = series().map((x) => ({ ...x, open: 300 - x.open, close: 300 - x.close, high: 300 - x.low, low: 300 - x.high }));
  const z = orderBlocks(c, { swing: 3 }).filter((x) => x.type === 'bear');
  assert.equal(z.length, 1); assert.equal(z[0].startTime, 8); assert.deepEqual([z[0].bottom, z[0].top], [196.6, 198.5]);
});
