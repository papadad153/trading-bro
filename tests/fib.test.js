import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fibPrices, makeTimeToLogical } from '../src/lib/fibPrimitive.js';

test('fib levels from swing low (A) to swing high (B)', () => {
  const lv = fibPrices(100, 200, true);
  const at = (label) => lv.find((l) => l.label === label).price;
  assert.equal(at('0'), 200); assert.equal(at('1'), 100); assert.equal(at('0.5'), 150);
  assert.ok(Math.abs(at('0.618') - 138.2) < 1e-9); assert.ok(Math.abs(at('0.382') - 161.8) < 1e-9);
  assert.ok(Math.abs(at('1.272 ext') - 227.2) < 1e-9); assert.ok(Math.abs(at('1.618 ext') - 261.8) < 1e-9);
});

test('fib from swing high to swing low (downtrend) mirrors', () => {
  const lv = fibPrices(200, 100, true);
  assert.ok(Math.abs(lv.find((l) => l.label === '0.618').price - 161.8) < 1e-9);
  assert.ok(Math.abs(lv.find((l) => l.label === '1.618 ext').price - 38.2) < 1e-9);
});

test('time → logical index works across timeframes and off both ends', () => {
  const c = Array.from({ length: 10 }, (_, i) => ({ time: 1000 + i * 100 }));
  const f = makeTimeToLogical(c);
  assert.equal(f(1300), 3); assert.equal(f(1350), 3.5); assert.equal(f(2100), 11); assert.equal(f(800), -2);
});
