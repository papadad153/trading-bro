import { useMemo, useState } from 'react';
import { fmtPrice, baseAsset, fmtSgt } from '../lib/format.js';
import { fmtDuration } from '../lib/signals.js';

export default function SignalsView({ data, tickers, onOpen }) {
  const [side, setSide] = useState('all');
  const [status, setStatus] = useState('all');
  const [sym, setSym] = useState('all');
  const [minConf, setMinConf] = useState(+(data.strategy?.min_score ?? 70));
  const symbols = [...new Set(data.signals.map((s) => s.symbol))];

  const rows = useMemo(() => data.signals.filter((s) =>
    (side === 'all' || s.side === side) && (status === 'all' || s.status === status) &&
    (sym === 'all' || s.symbol === sym) && s.confidence >= minConf
  ), [data.signals, side, status, sym, minConf]);

  return (
    <div>
      <div className="board-head"><div><h2>Signals</h2><div className="muted small">Buy / sell limit triggers saved from the live engine</div></div></div>
      <div className="filters card">
        <select value={sym} onChange={(e) => setSym(e.target.value)}>
          <option value="all">All symbols</option>{symbols.map((s) => <option key={s}>{s}</option>)}
        </select>
        <div className="chips">{['all', 'long', 'short'].map((s) => <button key={s} className={`chip ${side === s ? 'on' : ''}`} onClick={() => setSide(s)}>{s === 'all' ? 'All' : s === 'long' ? 'Buy' : 'Sell'}</button>)}</div>
        <div className="chips">{['all', 'active', 'taken', 'dismissed', 'expired'].map((s) => <button key={s} className={`chip ${status === s ? 'on' : ''}`} onClick={() => setStatus(s)}>{s[0].toUpperCase() + s.slice(1)}</button>)}</div>
        <label className="row gap-s small">Min confidence <input type="range" min="0" max="100" step="5" value={minConf} onChange={(e) => setMinConf(+e.target.value)} /> <b>{minConf}%</b></label>
      </div>
      <div className="signal-grid">
        {rows.map((s) => {
          const expired = s.status === 'active' && s.expires_at && new Date(s.expires_at) < new Date();
          const px = tickers[s.symbol]?.price;
          return (
            <div key={s.id} className={`card sig ${s.side}`}>
              <div className="row between">
                <div className="row gap-s"><b>{baseAsset(s.symbol)}</b><span className={`badge sm ${s.side}`}>{s.side === 'long' ? 'BUY LIMIT' : 'SELL LIMIT'}</span><span className="tag">{s.timeframe}</span></div>
                <span className={`status ${expired ? 'expired' : s.status}`}>{expired ? 'expired' : s.status}</span>
              </div>
              <div className="lv">
                {s.trigger_price && <span>Trigger <b>{fmtPrice(+s.trigger_price)}</b></span>}
                <span>Limit <b>{fmtPrice(+s.limit_price)}</b></span>
                <span>SL <b className="down">{fmtPrice(+s.stop_loss)}</b></span>
                {s.take_profit != null ? <span>TP <b className="up">{fmtPrice(+s.take_profit)}</b></span> : <span>Exit <b className="up">trailing</b></span>}
              </div>
              <div className="conf-bar"><div style={{ width: `${s.confidence}%` }} /></div>
              <div className="row between small muted">
                <span>{s.take_profit != null ? `R:R 1:${(Math.abs(s.take_profit - s.limit_price) / Math.abs(s.limit_price - s.stop_loss)).toFixed(1)} · ` : s.setup_type ? `${s.setup_type} · ` : ''}score {s.confidence} · {fmtSgt(s.candle_time)} SGT</span>
                {s.hold_minutes ? <span>⏱ max {fmtDuration(s.hold_minutes * 60000)}</span> : px && <span>now {fmtPrice(px)}</span>}
              </div>
              <ul className="reasons small">{(s.reasons || []).slice(0, 3).map((r) => <li key={r}>{r}</li>)}</ul>
              <div className="row gap">
                <button className="btn ghost sm" onClick={() => onOpen(s)}>Chart</button>
                {s.status === 'active' && !expired && <button className="btn ghost sm" onClick={() => data.updateSignal(s.id, { status: 'dismissed' })}>Dismiss</button>}
              </div>
            </div>
          );
        })}
        {!rows.length && <div className="muted pad">No signals match these filters yet. Keep the Trade tab open — triggers are saved as candles close.</div>}
      </div>
    </div>
  );
}
