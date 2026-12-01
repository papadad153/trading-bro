// Risk guardrails + live trade management. Pure functions (no I/O) so they can be unit-tested.
import { withDefaults } from './signals.js';

const SGT = 8 * 3600e3, DAY = 864e5;
export const sgtDayStart = (t = Date.now()) => { const d = new Date(t + SGT); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - SGT; };

/** 1R in account currency. */
export const rUnit = (profile) => (+profile?.account_size || 0) * ((+profile?.risk_per_trade_pct || 1) / 100);

/** R-multiple of a closed setup (uses stored r_multiple, else pnl / risk). */
export function tradeR(s) {
  if (s.r_multiple != null) return +s.r_multiple;
  const stop = s.initial_stop ?? s.stop_loss;
  const risk = s.limit_price && stop && s.quantity ? Math.abs(s.limit_price - stop) * s.quantity : null;
  return risk && s.pnl != null ? +s.pnl / risk : null;
}

/** Daily loss limit & losing-streak breaker (SGT day, current paper/live mode). */
export function dailyGuard(setups, profile, now = Date.now()) {
  const start = sgtDayStart(now), paper = profile?.paper_mode ?? true;
  const today = setups
    .filter((s) => s.stage === 'closed' && s.closed_at && new Date(s.closed_at).getTime() >= start && (s.is_paper ?? true) === paper)
    .sort((a, b) => new Date(a.closed_at) - new Date(b.closed_at));
  const rs = today.map(tradeR).filter((r) => r != null);
  const todayR = rs.reduce((a, b) => a + b, 0);
  let streak = 0; for (let i = rs.length - 1; i >= 0 && rs[i] <= 0; i--) streak++;
  const limit = +profile?.daily_loss_limit_r || 2, maxStreak = +profile?.max_consec_losses || 3;
  const reasons = [];
  if (todayR <= -limit) reasons.push(`Daily loss limit hit (${todayR.toFixed(2)}R ≤ −${limit}R)`);
  if (streak >= maxStreak) reasons.push(`${streak} losses in a row today`);
  return { paused: reasons.length > 0, reasons, todayR, streak, trades: rs.length, resumesAt: start + DAY };
}

/**
 * Exposure check for a NEW trade. Crypto majors are highly correlated, so all open crypto positions are
 * treated as one risk bucket: count and total open risk (in R) are capped.
 */
export function exposure(setups, profile, newSide = null) {
  const open = setups.filter((s) => s.stage === 'limit_set' || s.stage === 'in_position');
  const unit = rUnit(profile);
  const riskR = (s) => {
    if (s.tp1_hit) return 0; // stop at breakeven or better
    const stop = s.stop_loss; if (!s.limit_price || !stop || !s.quantity || !unit) return 1;
    return Math.max(0, (Math.abs(s.limit_price - stop) * s.quantity) / unit);
  };
  const openRiskR = open.reduce((a, s) => a + riskR(s), 0);
  const sameSide = newSide ? open.filter((s) => s.side === newSide).length : 0;
  const maxPos = +profile?.max_open_positions || 2, maxRisk = +profile?.max_open_risk_r || 2;
  const reasons = [];
  if (open.length + 1 > maxPos) reasons.push(`Max ${maxPos} open positions (you have ${open.length})`);
  if (openRiskR + 1 > maxRisk + 1e-9) reasons.push(`Open risk would be ${(openRiskR + 1).toFixed(1)}R > ${maxRisk}R cap`);
  return { blocked: reasons.length > 0, reasons, count: open.length, openRiskR, sameSide };
}

/** Approx isolated-margin liquidation price and the max leverage that keeps liquidation well beyond the stop. */
export function liquidation({ side, entry, stop, leverage, mmrPct = 0.5 }) {
  const m = mmrPct / 100, dir = side === 'long' ? 1 : -1;
  const liq = side === 'long' ? entry * (1 - 1 / leverage + m) : entry * (1 + 1 / leverage - m);
  const R = Math.abs(entry - stop);
  const safeBoundary = stop - dir * 0.5 * R; // liquidation must sit at least 0.5R beyond the stop
  const safe = side === 'long' ? liq < safeBoundary : liq > safeBoundary;
  const maxSafe = Math.max(1, Math.min(125, Math.floor(1 / (m + (1.5 * R) / entry))));
  return { liq, safe, maxSafe };
}

/** Event / weekend blackout for new entries. */
export function blackout(now, events = [], weekendFilter = false) {
  for (const e of events) {
    const t = new Date(e.starts_at).getTime();
    if (now >= t - (e.window_before_min ?? 60) * 60e3 && now <= t + (e.window_after_min ?? 60) * 60e3) return `News blackout: ${e.title}`;
  }
  if (weekendFilter) { const d = new Date(now).getUTCDay(); if (d === 0 || d === 6) return 'Weekend filter (thin liquidity)'; }
  return null;
}

/** Funding-rate crowding warning (% per 8h). */
export function fundingWarning(side, ratePct) {
  if (ratePct == null) return null;
  if (side === 'long' && ratePct >= 0.03) return `Longs crowded — funding +${ratePct.toFixed(3)}%/8h (you pay to hold)`;
  if (side === 'short' && ratePct <= -0.03) return `Shorts crowded — funding ${ratePct.toFixed(3)}%/8h (you pay to hold)`;
  return null;
}

/** Final P&L, fees and R for a setup closing at `exit` (handles a TP1 partial already taken). */
export function closeOut(s, exit, strategy) {
  const st = withDefaults(strategy);
  const dir = s.side === 'long' ? 1 : -1, qty = +s.quantity || 0, entry = +s.limit_price;
  const f1 = s.tp1_hit ? (s.tp1_pct ?? 50) / 100 : 0;
  const tp1 = f1 > 0 ? +s.tp1 : 0;
  const gross = qty * (f1 * ((tp1 - entry) * dir) + (1 - f1) * ((exit - entry) * dir));
  const fees = qty * (entry * st.maker_fee_pct / 100 + f1 * tp1 * st.maker_fee_pct / 100 + (1 - f1) * exit * st.taker_fee_pct / 100);
  const pnl = +(gross - fees).toFixed(2);
  const R = Math.abs(entry - +(s.initial_stop ?? s.stop_loss)) * qty;
  return { exit_price: exit, pnl, fees: +fees.toFixed(4), r_multiple: R ? +(pnl / R).toFixed(3) : null };
}

/**
 * One management step for an open setup at the latest price. Returns { patch, events[] } or null.
 * events: [{kind:'fill'|'tp1'|'trail'|'close'|'mae', ...}] — the caller writes the patch and shows alerts.
 */
export function manageStep(s, px, strategy, now = Date.now()) {
  if (!px || !s.limit_price) return null;
  const dir = s.side === 'long' ? 1 : -1, entry = +s.limit_price;
  const events = [], patch = {};

  if (s.stage === 'limit_set') {
    if ((px - entry) * dir <= 0) {
      Object.assign(patch, { stage: 'in_position', filled_at: new Date(now).toISOString(), peak_price: entry,
        initial_stop: s.initial_stop ?? s.stop_loss, mae_r: 0, mfe_r: 0 });
      if (s.hold_minutes) patch.due_at = new Date(now + s.hold_minutes * 60000).toISOString();
      events.push({ kind: 'fill' });
      return { patch, events };
    }
    return null;
  }
  if (s.stage !== 'in_position') return null;

  const stop = +s.stop_loss, init = +(s.initial_stop ?? s.stop_loss), R = Math.abs(entry - init);
  if (R > 0) {
    const r = ((px - entry) * dir) / R;
    if (s.mae_r == null || r < +s.mae_r - 0.05) patch.mae_r = +Math.min(r, +s.mae_r || 0).toFixed(3);
    if (s.mfe_r == null || r > +s.mfe_r + 0.05) patch.mfe_r = +Math.max(r, +s.mfe_r || 0).toFixed(3);
  }
  // stop / trailing stop hit
  if (stop && (px - stop) * dir <= 0) {
    Object.assign(patch, { stage: 'closed', closed_at: new Date(now).toISOString(), ...closeOut(s, stop, strategy) });
    events.push({ kind: 'close', reason: s.tp1_hit ? (stop === entry ? 'breakeven' : 'trail') : Math.abs(stop - init) > 1e-12 ? 'trail' : 'stop', price: stop });
    return { patch, events };
  }
  // TP1: take partial, stop → breakeven
  if (!s.tp1_hit && s.tp1 && (px - +s.tp1) * dir >= 0) {
    Object.assign(patch, { tp1_hit: true, stop_loss: entry, peak_price: px });
    events.push({ kind: 'tp1', price: +s.tp1 });
    return { patch, events };
  }
  // Legacy setups (no TP1): fixed take profit
  if (!s.tp1 && s.take_profit && (px - +s.take_profit) * dir >= 0) {
    Object.assign(patch, { stage: 'closed', closed_at: new Date(now).toISOString(), ...closeOut(s, +s.take_profit, strategy) });
    events.push({ kind: 'close', reason: 'target', price: +s.take_profit });
    return { patch, events };
  }
  // trail the runner after TP1 (v2) or from the start / after +1R (v3, no TP1)
  const peak = dir === 1 ? Math.max(+s.peak_price || entry, px) : Math.min(+s.peak_price || entry, px);
  const v3trail = !s.tp1 && s.trail_from_r != null && R > 0 && ((peak - entry) * dir) / R >= +s.trail_from_r;
  if (R > 0 && Math.abs(peak - (+s.peak_price || entry)) >= 0.05 * R) patch.peak_price = peak;
  if ((s.tp1_hit || v3trail) && s.atr_at_entry && s.trail_mult) {
    const trail = peak - dir * +s.trail_mult * +s.atr_at_entry;
    if ((trail - stop) * dir > 0 && Math.abs(trail - stop) >= 0.1 * R) {
      patch.stop_loss = trail;
      events.push({ kind: 'trail', price: trail });
    }
  }
  return Object.keys(patch).length ? { patch, events } : null;
}

/* ---------- Tradable-market rule ----------
 * Only trade coin/timeframe pairs whose latest backtest (same engine + minimum score) reached the required grade
 * with at least 30 trades. Backtests older than 14 days are flagged as stale.
 */
export const GRADE_RANK = { S: 5, A: 4, B: 3, C: 2, D: 1, F: 0 };
export const STALE_DAYS = 14;

export function latestBacktest(backtests, symbol, tf, strategy) {
  const engine = strategy?.engine || 'v2', min = +(strategy?.min_score ?? 70);
  return backtests
    .filter((b) => b.symbol === symbol && b.timeframe === tf && (b.params?.engine || 'v2') === engine && +(b.params?.min_score ?? 60) === min)
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0] || null;
}

export function marketStatus(backtests, symbol, tf, strategy, minGrade, now = Date.now()) {
  const bt = latestBacktest(backtests, symbol, tf, strategy);
  const stale = !!bt && now - new Date(bt.created_at).getTime() > STALE_DAYS * 864e5;
  const n = +(bt?.metrics?.n ?? 0);
  if (!minGrade) return { ok: true, off: true, bt, stale, reason: null };
  if (!bt) return { ok: false, bt, stale, reason: `Not backtested yet (${strategy?.engine === 'classic' ? 'Classic' : 'v2'}, score ${strategy?.min_score ?? 70}+)` };
  if (n < 30) return { ok: false, bt, stale, reason: `Backtest has only ${n} trades (needs 30+)` };
  if ((GRADE_RANK[bt.grade] ?? -1) < GRADE_RANK[minGrade]) return { ok: false, bt, stale, reason: `Graded ${bt.grade} — needs ${minGrade} or better` };
  return { ok: true, bt, stale, reason: null };
}
