import { useState } from 'react';
import { STAGES } from './Board.jsx';
import { closeOut } from '../lib/risk.js';
import { TIMEFRAMES } from '../lib/market.js';
import { toLocalInput, fromSgtInput } from '../lib/format.js';

const num = (v) => (v === '' || v == null ? null : +v);

export default function SetupModal({ initial, data, onClose }) {
  const isEdit = !!initial.id;
  const [f, setF] = useState({
    symbol: initial.symbol || data.profile?.default_symbol || 'BTCUSDT',
    side: initial.side || 'long', stage: initial.stage || 'watching', timeframe: initial.timeframe || '15m',
    trigger_price: initial.trigger_price ?? '', limit_price: initial.limit_price ?? '', stop_loss: initial.stop_loss ?? '', take_profit: initial.take_profit ?? '',
    quantity: initial.quantity ?? '', hold_hours: initial.hold_minutes ? +(initial.hold_minutes / 60).toFixed(2) : '', leverage: initial.leverage ?? data.profile?.default_leverage ?? 5,
    due_at: toLocalInput(initial.due_at || new Date(Date.now() + 864e5).toISOString()),
    exit_price: initial.exit_price ?? '', notes: initial.notes || '',
    tp1: initial.tp1 ?? '', is_paper: initial.is_paper ?? data.profile?.paper_mode ?? true,
  });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const save = async (e) => {
    e.preventDefault(); setErr('');
    const row = {
      symbol: f.symbol.toUpperCase().trim(), side: f.side, stage: f.stage, timeframe: f.timeframe,
      trigger_price: num(f.trigger_price), limit_price: num(f.limit_price), stop_loss: num(f.stop_loss), take_profit: num(f.take_profit),
      quantity: num(f.quantity), hold_minutes: f.hold_hours === '' ? null : Math.round(+f.hold_hours * 60), leverage: +f.leverage || 1, due_at: fromSgtInput(f.due_at),
      exit_price: num(f.exit_price), notes: f.notes || null, tp1: num(f.tp1), is_paper: !!f.is_paper,
    };
    if (!isEdit || initial.initial_stop == null) row.initial_stop = row.stop_loss;
    if (row.limit_price && row.stop_loss && ((row.side === 'long' && row.stop_loss >= row.limit_price) || (row.side === 'short' && row.stop_loss <= row.limit_price)))
      return setErr(`Stop loss must be ${row.side === 'long' ? 'below' : 'above'} the limit price for a ${row.side}.`);
    if (row.exit_price != null && row.quantity) {
      const c = closeOut({ ...initial, ...row, tp1_hit: initial.tp1_hit, tp1_pct: initial.tp1_pct ?? 50 }, row.exit_price, data.strategy);
      Object.assign(row, { pnl: c.pnl, fees: c.fees, r_multiple: c.r_multiple });
    }
    try {
      if (isEdit) await data.updateSetup(initial.id, row); else await data.createSetup(row);
      onClose();
    } catch (e2) { setErr(e2.message); }
  };

  const del = async () => { if (confirmDelete()) { await data.deleteSetup(initial.id); onClose(); } };

  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal card" onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <div className="row between"><h3>{isEdit ? 'Edit setup' : 'New limit setup'}</h3><button type="button" className="x" onClick={onClose}>×</button></div>
        <div className="seg">
          {['long', 'short'].map((s) => <button type="button" key={s} className={`seg-btn ${f.side === s ? s : ''}`} onClick={() => setF({ ...f, side: s })}>{s === 'long' ? 'Long (Buy)' : 'Short (Sell)'}</button>)}
        </div>
        <div className="form-grid">
          <label>Symbol<input value={f.symbol} onChange={set('symbol')} required /></label>
          <label>Timeframe<select value={f.timeframe} onChange={set('timeframe')}>{TIMEFRAMES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select></label>
          <label>Stage<select value={f.stage} onChange={set('stage')}>{STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select></label>
          <label>Due date (SGT)<input type="datetime-local" value={f.due_at} onChange={set('due_at')} /></label>
          <label>Trigger price<input type="number" step="any" value={f.trigger_price} onChange={set('trigger_price')} /></label>
          <label>Limit price<input type="number" step="any" value={f.limit_price} onChange={set('limit_price')} /></label>
          <label>Stop loss<input type="number" step="any" value={f.stop_loss} onChange={set('stop_loss')} /></label>
          <label>TP1 (partial)<input type="number" step="any" value={f.tp1} onChange={set('tp1')} /></label>
          <label>Take profit / target<input type="number" step="any" value={f.take_profit} onChange={set('take_profit')} /></label>
          <label>Quantity<input type="number" step="any" value={f.quantity} onChange={set('quantity')} /></label>
          <label>Leverage<input type="number" min="1" max="125" value={f.leverage} onChange={set('leverage')} /></label>
          <label>Max hold (hours)<input type="number" step="any" value={f.hold_hours} onChange={set('hold_hours')} /></label>
          <label>Exit price<input type="number" step="any" value={f.exit_price} onChange={set('exit_price')} placeholder="when closed" /></label>
        </div>
        <label className="check"><input type="checkbox" checked={!!f.is_paper} onChange={(e) => setF({ ...f, is_paper: e.target.checked })} /> Paper trade (forward-test, no real money)</label>
        <label>Notes<textarea rows="2" value={f.notes} onChange={set('notes')} /></label>
        {err && <div className="error small">{err}</div>}
        <div className="row gap">
          <button className="btn primary grow">{isEdit ? 'Save' : 'Create'}</button>
          {isEdit && <button type="button" className="btn ghost danger" onClick={del}>Delete</button>}
        </div>
      </form>
    </div>
  );
}

// eslint-disable-next-line no-restricted-globals
const confirmDelete = () => window.confirm('Delete this setup?');
