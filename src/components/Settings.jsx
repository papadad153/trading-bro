import { useEffect, useState } from 'react';
import { TIMEFRAMES, SOURCES } from '../lib/market.js';
import { requestNotifications } from '../lib/notify.js';
import { fromSgtInput, fmtSgt } from '../lib/format.js';

// [key, label, step, help]
const STRAT_GROUPS = [
  ['Signal', [
    ['min_score', 'Minimum score to trade (50–100)', 5],
    ['ema_fast', 'EMA fast', 1], ['ema_slow', 'EMA slow (pullback level)', 1], ['ema_trend', 'EMA trend', 1],
    ['rsi_period', 'RSI period', 1], ['rsi_overbought', 'RSI overbought', 1], ['rsi_oversold', 'RSI oversold', 1],
  ]],
  ['Filters', [
    ['htf_filter', 'Higher-timeframe trend filter', 'bool'], ['adx_min', 'Min ADX (0 = off)', 1], ['volume_filter', 'Volume confirmation', 'bool'],
  ]],
  ['Entry, stop & exits', [
    ['limit_offset_atr', 'Limit offset (ATR ×) if no EMA pullback', 0.05], ['swing_lookback', 'Swing stop lookback (candles, 0 = ATR stop)', 1],
    ['atr_sl_mult', 'ATR stop × (if lookback 0)', 0.1], ['atr_period', 'ATR period', 1],
    ['tp1_r', 'TP1 at (R)', 0.1], ['tp1_pct', 'TP1 close %', 5], ['trail_atr_mult', 'Trail runner (ATR ×)', 0.1], ['reward_risk', 'Reference target (R)', 0.1],
  ]],
  ['v3 setups (only used by v3)', [
    ['v3_breakouts', 'Breakout-retest entries', 'bool'], ['v3_pullbacks', 'Trend-pullback entries (long)', 'bool'], ['v3_shorts', 'Allow short breakdowns', 'bool'],
  ]],
  ['Costs (used in backtests & P&L)', [
    ['maker_fee_pct', 'Maker fee %', 0.005], ['taker_fee_pct', 'Taker fee %', 0.005], ['slippage_pct', 'Slippage on stops %', 0.005], ['funding_pct_8h', 'Funding % per 8h', 0.005],
  ]],
];
const RISK_FIELDS = [
  ['daily_loss_limit_r', 'Daily loss limit (R)', 0.5], ['max_consec_losses', 'Pause after N losses in a row', 1],
  ['max_open_positions', 'Max open positions', 1], ['max_open_risk_r', 'Max total open risk (R)', 0.5], ['mmr_pct', 'Maintenance margin %', 0.1],
];

export default function Settings({ data, user, onSignOut }) {
  const [p, setP] = useState(null);
  const [s, setS] = useState(null);
  const [msg, setMsg] = useState('');
  const [ev, setEv] = useState({ title: '', at: '', before: 60, after: 60 });
  const [perm, setPerm] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported');
  useEffect(() => { if (data.profile) setP(data.profile); }, [data.profile]);
  useEffect(() => { if (data.strategy?.id) setS(data.strategy); }, [data.strategy]);
  if (!p || !s) return <div className="muted pad">Loading…</div>;
  const flash = (m) => { setMsg(m); setTimeout(() => setMsg(''), 2000); };

  const saveProfile = async (e) => {
    e.preventDefault();
    await data.updateProfile({
      display_name: p.display_name, default_symbol: p.default_symbol.toUpperCase(), default_timeframe: p.default_timeframe,
      account_size: +p.account_size, risk_per_trade_pct: +p.risk_per_trade_pct, default_leverage: +p.default_leverage, data_source: p.data_source,
      ...Object.fromEntries(RISK_FIELDS.map(([k]) => [k, +p[k]])), weekend_filter: !!p.weekend_filter, paper_mode: !!p.paper_mode, min_market_grade: p.min_market_grade || null,
    });
    flash('Account & risk saved');
  };
  const saveStrategy = async (e) => {
    e.preventDefault();
    const patch = { engine: s.engine || 'v2' };
    STRAT_GROUPS.forEach(([, fields]) => fields.forEach(([k, , step]) => { patch[k] = step === 'bool' ? !!s[k] : +s[k]; }));
    await data.updateStrategy(patch);
    flash('Strategy saved — re-run the backtest to re-grade it');
  };
  const addEvent = async (e) => {
    e.preventDefault();
    if (!ev.title || !ev.at) return;
    await data.addEvent({ title: ev.title, starts_at: fromSgtInput(ev.at), window_before_min: +ev.before, window_after_min: +ev.after });
    setEv({ title: '', at: '', before: 60, after: 60 });
  };

  return (
    <div className="settings">
      <h2>Settings</h2>
      {msg && <div className="toast-inline">{msg}</div>}
      <form className="card" onSubmit={saveProfile}>
        <div className="card-title">Account</div>
        <div className="form-grid">
          <label>Name<input value={p.display_name || ''} onChange={(e) => setP({ ...p, display_name: e.target.value })} /></label>
          <label>Default symbol<input value={p.default_symbol} onChange={(e) => setP({ ...p, default_symbol: e.target.value })} /></label>
          <label>Default timeframe<select value={p.default_timeframe} onChange={(e) => setP({ ...p, default_timeframe: e.target.value })}>{TIMEFRAMES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select></label>
          <label>Account size (USDT)<input type="number" step="any" value={p.account_size} onChange={(e) => setP({ ...p, account_size: e.target.value })} /></label>
          <label>Risk per trade % (= 1R)<input type="number" step="0.1" value={p.risk_per_trade_pct} onChange={(e) => setP({ ...p, risk_per_trade_pct: e.target.value })} /></label>
          <label>Market data source<select value={p.data_source === 'bybit' ? 'bybit' : 'binance'} onChange={(e) => setP({ ...p, data_source: e.target.value })}>{SOURCES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select></label>
          <label>Default leverage<input type="number" min="1" max="125" value={p.default_leverage} onChange={(e) => setP({ ...p, default_leverage: e.target.value })} /></label>
        </div>
        <div className="card-title">Risk guardrails</div>
        <div className="form-grid">
          {RISK_FIELDS.map(([k, label, step]) => <label key={k}>{label}<input type="number" step={step} value={p[k] ?? ''} onChange={(e) => setP({ ...p, [k]: e.target.value })} /></label>)}
        </div>
        <div className="form-grid">
          <label>Only trade markets graded
            <select value={p.min_market_grade ?? ''} onChange={(e) => setP({ ...p, min_market_grade: e.target.value || null })}>
              <option value="S">S only</option><option value="A">A or better</option><option value="B">B or better (recommended)</option><option value="C">C or better</option><option value="">Off — trade any market</option>
            </select></label>
        </div>
        <p className="muted small">Uses each coin + timeframe's latest backtest with your current strategy and minimum score (30+ trades required). Untested markets don't show signals until you backtest them.</p>
        <label className="check"><input type="checkbox" checked={!!p.weekend_filter} onChange={(e) => setP({ ...p, weekend_filter: e.target.checked })} /> Block new entries on weekends (thin liquidity)</label>
        <label className="check"><input type="checkbox" checked={!!p.paper_mode} onChange={(e) => setP({ ...p, paper_mode: e.target.checked })} /> Paper-trading mode — new board trades are paper trades (recommended for 4–8 weeks before real money)</label>
        <p className="muted small">All open crypto positions are treated as one risk bucket because BTC, ETH and SOL move together. The leverage on each signal is capped so liquidation sits well beyond the stop loss.</p>
        <button className="btn primary">Save account & risk</button>
      </form>

      <form className="card" onSubmit={saveStrategy}>
        <div className="card-title">Strategy</div>
        <div className="engine-pick">
          {[['v2', 'v2 — filtered', 'Higher-timeframe trend, ADX and volume filters · swing stop · TP1 50% → breakeven → trailing runner'],
            ['classic', 'Classic — original', 'Your first setup: no filters · stop 1.5× ATR · full take profit at 2R'],
            ['v3', 'v3 — 4H trend rider', 'Daily-trend breakouts (long & short) + trend pullbacks (long) · ATR trailing stop, no fixed target · built for 4H']].map(([k, t, d]) => (
            <button type="button" key={k} className={`engine-opt ${(s.engine || 'v2') === k ? 'on' : ''}`} onClick={() => setS({ ...s, engine: k })}>
              <b>{t}</b><span className="muted small">{d}</span>
            </button>
          ))}
        </div>
        <p className="muted small">Switch any time and press Save. Risk guardrails, paper mode and the journal apply to both. Tip: backtest both on the Backtest page and keep the one with the better out-of-sample result.</p>
        {STRAT_GROUPS.map(([g, fields]) => (
          <div key={g}>
            <div className="sub-title">{g}</div>
            <div className="form-grid">
              {fields.map(([k, label, step]) => step === 'bool'
                ? <label key={k} className="check"><input type="checkbox" checked={!!s[k]} onChange={(e) => setS({ ...s, [k]: e.target.checked })} /> {label}</label>
                : <label key={k}>{label}<input type="number" step={step} value={s[k] ?? ''} onChange={(e) => setS({ ...s, [k]: e.target.value })} /></label>)}
            </div>
          </div>
        ))}
        <p className="muted small">Changing settings changes results — always re-run the backtest and compare out-of-sample numbers before trusting a change.</p>
        <button className="btn primary">Save strategy</button>
      </form>

      <div className="card">
        <div className="card-title">News blackouts (SGT)</div>
        <p className="muted small">No new entries around high-impact events (CPI, FOMC, NFP). Add them from an economic calendar.</p>
        <form className="event-form" onSubmit={addEvent}>
          <input placeholder="Event, e.g. US CPI" value={ev.title} onChange={(e) => setEv({ ...ev, title: e.target.value })} />
          <input type="datetime-local" value={ev.at} onChange={(e) => setEv({ ...ev, at: e.target.value })} />
          <label className="inline">Before (min)<input type="number" value={ev.before} onChange={(e) => setEv({ ...ev, before: e.target.value })} /></label>
          <label className="inline">After (min)<input type="number" value={ev.after} onChange={(e) => setEv({ ...ev, after: e.target.value })} /></label>
          <button className="btn ghost">Add</button>
        </form>
        {data.events.filter((x) => new Date(x.starts_at).getTime() > Date.now() - 864e5).map((x) => (
          <div key={x.id} className="saved-row"><b>{x.title}</b><span className="muted small grow">{fmtSgt(x.starts_at, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })} SGT · −{x.window_before_min}/+{x.window_after_min} min</span><button className="x" onClick={() => data.deleteEvent(x.id)}>×</button></div>
        ))}
      </div>

      <div className="card">
        <div className="card-title">Alerts</div>
        <p className="muted small">Browser notifications for new signals, fills, TP1, stop moves, exits and time stops (while the app is open).</p>
        <button className="btn ghost" onClick={async () => setPerm(await requestNotifications())} disabled={perm === 'granted'}>
          {perm === 'granted' ? 'Notifications enabled ✓' : 'Enable notifications'}
        </button>
      </div>

      <div className="card row between">
        <span className="muted small">Signed in as {user.email}</span>
        <button className="btn ghost danger" onClick={onSignOut}>Sign out</button>
      </div>
      <p className="muted small disclaimer">Signals are generated from technical indicators for informational purposes only. They are not financial advice. Futures trading with leverage carries a high risk of loss.</p>
    </div>
  );
}
