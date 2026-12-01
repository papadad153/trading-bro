import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toLocalInput, fromSgtInput, chartTick } from '../src/lib/format.js';

test('SGT conversions are device-timezone independent', () => {
  assert.equal(toLocalInput('2026-12-01T06:00:00Z'), '2026-12-01T14:00');
  assert.equal(fromSgtInput('2026-12-01T14:00'), '2026-12-01T06:00:00.000Z');
  assert.equal(chartTick(Date.parse('2026-12-01T06:00:00Z') / 1000, 3), '14:00');
});
