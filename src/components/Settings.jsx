import { useEffect, useState } from 'react';
import { TIMEFRAMES, SOURCES } from '../lib/market.js';
import { requestNotifications } from '../lib/notify.js';

const STRAT_FIELDS = [
  ['ema_fast', 'EMA fast', 1], ['ema_slow', 'EMA slow', 1], ['ema_trend', 'EMA trend', 1],
  ['rsi_period', 'RSI period', 1], ['rsi_overbought', 'RSI overbought', 1], ['rsi_oversold', 'RSI oversold', 1],
  ['atr_period', 'ATR period', 1], ['atr_sl_mult', 'Stop = ATR ×', 0.1], ['reward_risk', 'Reward : Risk', 0.1],
  ['limit_offset_atr', 'Limit offset (ATR ×)', 0.05],
];

export default function Settings({ data, user, onSignOut }) {
  const [p, setP] = useState(null);
  const [s, setS] = useState(null);
  const [msg, setMsg] = useState('');
  const [perm, setPerm] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported');
  useEffect(() => { if (data.profile) setP(data.profile); }, [data.profile]);
  useEffect(() => { if (data.strategy?.id) setS(data.strategy); }, [data.strategy]);
  if (!p || !s) return <div className="muted pad">Loading…</div>;

  const saveProfile = async (e) => {
    e.preventDefault();
    await data.updateProfile({ display_name: p.display_name, default_symbol: p.default_symbol.toUpperCase(), default_timeframe: p.default_timeframe, account_size: +p.account_size, risk_per_trade_pct: +p.risk_per_trade_pct, default_leverage: +p.default_leverage, data_source: p.data_source });
    setMsg('Profile saved'); setTimeout(() => setMsg(''), 2000);
  };
  const saveStrategy = async (e) => {
    e.preventDefault();
    const patch = Object.fromEntries(STRAT_FIELDS.map(([k]) => [k, +s[k]]));
    await data.updateStrategy(patch);
    setMsg('Strategy saved'); setTimeout(() => setMsg(''), 2000);
  };

  return (
    <div className="settings">
      <h2>Settings</h2>
      {msg && <div className="toast-inline">{msg}</div>}
      <form className="card" onSubmit={saveProfile}>
        <div className="card-title">Account & risk</div>
        <div className="form-grid">
          <label>Name<input value={p.display_name || ''} onChange={(e) => setP({ ...p, display_name: e.target.value })} /></label>
          <label>Default symbol<input value={p.default_symbol} onChange={(e) => setP({ ...p, default_symbol: e.target.value })} /></label>
          <label>Default timeframe<select value={p.default_timeframe} onChange={(e) => setP({ ...p, default_timeframe: e.target.value })}>{TIMEFRAMES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select></label>
          <label>Account size (USDT)<input type="number" step="any" value={p.account_size} onChange={(e) => setP({ ...p, account_size: e.target.value })} /></label>
          <label>Risk per trade %<input type="number" step="0.1" value={p.risk_per_trade_pct} onChange={(e) => setP({ ...p, risk_per_trade_pct: e.target.value })} /></label>
          <label>Market data source<select value={p.data_source || 'cryptocom'} onChange={(e) => setP({ ...p, data_source: e.target.value })}>{SOURCES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select></label>
          <label>Default leverage<input type="number" min="1" max="125" value={p.default_leverage} onChange={(e) => setP({ ...p, default_leverage: e.target.value })} /></label>
        </div>
        <button className="btn primary">Save</button>
      </form>

      <form className="card" onSubmit={saveStrategy}>
        <div className="card-title">Signal strategy (EMA cross + RSI + MACD + ATR)</div>
        <div className="form-grid">
          {STRAT_FIELDS.map(([k, label, step]) => (
            <label key={k}>{label}<input type="number" step={step} value={s[k]} onChange={(e) => setS({ ...s, [k]: e.target.value })} /></label>
          ))}
        </div>
        <p className="muted small">Entry is a limit order offset from the close by ATR × offset (buy below / sell above market). Stop = ATR × multiplier from entry; target = stop distance × reward:risk.</p>
        <button className="btn primary">Save strategy</button>
      </form>

      <div className="card">
        <div className="card-title">Alerts</div>
        <p className="muted small">Browser notifications fire when a new buy/sell trigger appears or a board limit/SL/TP is hit (while the app is open).</p>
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
