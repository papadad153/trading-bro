import { useState } from 'react';
import { STAGES, calcPnl } from './Board.jsx';
import { TIMEFRAMES } from '../lib/market.js';
import { toLocalInput } from '../lib/format.js';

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
  });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const save = async (e) => {
    e.preventDefault(); setErr('');
    const row = {
      symbol: f.symbol.toUpperCase().trim(), side: f.side, stage: f.stage, timeframe: f.timeframe,
      trigger_price: num(f.trigger_price), limit_price: num(f.limit_price), stop_loss: num(f.stop_loss), take_profit: num(f.take_profit),
      quantity: num(f.quantity), hold_minutes: f.hold_hours === '' ? null : Math.round(+f.hold_hours * 60), leverage: +f.leverage || 1, due_at: f.due_at ? new Date(f.due_at).toISOString() : null,
      exit_price: num(f.exit_price), notes: f.notes || null,
    };
    if (row.limit_price && row.stop_loss && ((row.side === 'long' && row.stop_loss >= row.limit_price) || (row.side === 'short' && row.stop_loss <= row.limit_price)))
      return setErr(`Stop loss must be ${row.side === 'long' ? 'below' : 'above'} the limit price for a ${row.side}.`);
    if (row.exit_price != null) row.pnl = calcPnl(row, row.exit_price);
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
          <label>Due date<input type="datetime-local" value={f.due_at} onChange={set('due_at')} /></label>
          <label>Trigger price<input type="number" step="any" value={f.trigger_price} onChange={set('trigger_price')} /></label>
          <label>Limit price<input type="number" step="any" value={f.limit_price} onChange={set('limit_price')} /></label>
          <label>Stop loss<input type="number" step="any" value={f.stop_loss} onChange={set('stop_loss')} /></label>
          <label>Take profit<input type="number" step="any" value={f.take_profit} onChange={set('take_profit')} /></label>
          <label>Quantity<input type="number" step="any" value={f.quantity} onChange={set('quantity')} /></label>
          <label>Leverage<input type="number" min="1" max="125" value={f.leverage} onChange={set('leverage')} /></label>
          <label>Max hold (hours)<input type="number" step="any" value={f.hold_hours} onChange={set('hold_hours')} /></label>
          <label>Exit price<input type="number" step="any" value={f.exit_price} onChange={set('exit_price')} placeholder="when closed" /></label>
        </div>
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
