import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dailyGuard, exposure, liquidation, blackout, closeOut, manageStep, sgtDayStart } from '../src/lib/risk.js';

const profile = { account_size: 1000, risk_per_trade_pct: 1, daily_loss_limit_r: 2, max_consec_losses: 3, max_open_positions: 2, max_open_risk_r: 2, paper_mode: true };
const now = Date.parse('2026-12-01T10:00:00Z'); // 18:00 SGT

test('SGT day start', () => { assert.equal(new Date(sgtDayStart(now)).toISOString(), '2026-11-30T16:00:00.000Z'); });

test('daily guard pauses after -2R or 3 straight losses', () => {
  const c = (r, h) => ({ stage: 'closed', is_paper: true, r_multiple: r, closed_at: new Date(now - h * 3600e3).toISOString() });
  assert.equal(dailyGuard([c(-1, 3), c(-1.1, 2)], profile, now).paused, true);
  assert.equal(dailyGuard([c(-0.3, 3), c(-0.2, 2), c(-0.1, 1)], profile, now).paused, true);
  assert.equal(dailyGuard([c(-1, 3), c(2, 2)], profile, now).paused, false);
  assert.equal(dailyGuard([c(-5, 20)], profile, now).paused, false); // yesterday SGT
});

test('exposure caps positions and open risk', () => {
  const o = (stage, extra = {}) => ({ stage, side: 'long', limit_price: 100, stop_loss: 98, quantity: 5, ...extra }); // 10$ = 1R
  assert.equal(exposure([o('in_position')], profile).blocked, false);
  assert.equal(exposure([o('in_position'), o('limit_set')], profile).blocked, true);
  assert.equal(exposure([o('in_position', { tp1_hit: true })], profile).openRiskR, 0);
});

test('liquidation safety', () => {
  const ok = liquidation({ side: 'long', entry: 100, stop: 98, leverage: 5 });
  assert.ok(ok.safe); assert.ok(ok.liq < 97);
  const bad = liquidation({ side: 'long', entry: 100, stop: 98, leverage: 50 });
  assert.equal(bad.safe, false);
  assert.ok(liquidation({ side: 'long', entry: 100, stop: 98, leverage: ok.maxSafe }).safe);
  assert.equal(liquidation({ side: 'long', entry: 100, stop: 98, leverage: ok.maxSafe + 3 }).safe, false);
});

test('blackout windows', () => {
  assert.match(blackout(now, [{ title: 'CPI', starts_at: new Date(now + 30 * 60e3).toISOString() }]), /CPI/);
  assert.equal(blackout(now, [{ title: 'CPI', starts_at: new Date(now + 3 * 3600e3).toISOString() }]), null);
  assert.match(blackout(Date.parse('2026-12-05T10:00:00Z'), [], true), /Weekend/); // Saturday
});

test('manage: fill → TP1 (BE) → trail → close with partial', () => {
  const st = { maker_fee_pct: 0, taker_fee_pct: 0 };
  let s = { stage: 'limit_set', side: 'long', limit_price: 100, stop_loss: 98, tp1: 102, tp1_pct: 50, quantity: 1, atr_at_entry: 1, trail_mult: 2, hold_minutes: 60 };
  const step = (px) => { const r = manageStep(s, px, st, now); if (r) s = { ...s, ...r.patch }; return r; };
  assert.equal(step(99.9).events[0].kind, 'fill');
  assert.equal(step(102.1).events[0].kind, 'tp1'); assert.equal(s.stop_loss, 100);
  assert.equal(step(106).events.at(-1).kind, 'trail'); assert.equal(s.stop_loss, 104);
  const fin = step(103.9);
  assert.equal(fin.events[0].kind, 'close'); assert.equal(fin.events[0].reason, 'trail');
  // 0.5×2 + 0.5×4 = 3 → R = 3/2 = 1.5
  assert.equal(s.pnl, 3); assert.equal(s.r_multiple, 1.5);
});

test('closeOut charges fees', () => {
  const r = closeOut({ side: 'short', limit_price: 100, stop_loss: 102, quantity: 2, tp1_hit: false }, 102, { maker_fee_pct: 0.02, taker_fee_pct: 0.05 });
  assert.ok(r.pnl < -4 && r.r_multiple < -1);
});

import { marketStatus } from '../src/lib/risk.js';
test('tradable-market rule', () => {
  const st = { engine: 'v2', min_score: 70 };
  const bt = (grade, n, daysAgo = 1, extra = {}) => ({ symbol: 'SOLUSDT', timeframe: '15m', grade, metrics: { n }, params: { engine: 'v2', min_score: 70, ...extra }, created_at: new Date(now - daysAgo * 864e5).toISOString() });
  assert.equal(marketStatus([], 'SOLUSDT', '15m', st, 'B', now).ok, false);
  assert.equal(marketStatus([bt('B', 93)], 'SOLUSDT', '15m', st, 'B', now).ok, true);
  assert.equal(marketStatus([bt('C', 93)], 'SOLUSDT', '15m', st, 'B', now).ok, false);
  assert.equal(marketStatus([bt('A', 12)], 'SOLUSDT', '15m', st, 'B', now).ok, false); // too few trades
  assert.equal(marketStatus([bt('A', 90, 2), bt('C', 90, 1)], 'SOLUSDT', '15m', st, 'B', now).ok, false); // latest wins
  assert.equal(marketStatus([bt('B', 90, 1, { engine: 'classic' })], 'SOLUSDT', '15m', st, 'B', now).ok, false); // other engine ignored
  assert.equal(marketStatus([bt('B', 90, 20)], 'SOLUSDT', '15m', st, 'B', now).stale, true);
  assert.equal(marketStatus([], 'SOLUSDT', '15m', st, null, now).ok, true); // rule off
});
