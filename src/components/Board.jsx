import { useMemo, useState } from 'react';
import { fmtPrice, fmtDue, fmtMoney as fmtUsd, baseAsset } from '../lib/format.js';
import { fmtDuration } from '../lib/signals.js';
import { closeOut } from '../lib/risk.js';

export const STAGES = [
  { key: 'watching', label: 'Watching', hint: 'Ideas to monitor' },
  { key: 'limit_set', label: 'Limit Set', hint: 'Limit order placed' },
  { key: 'in_position', label: 'In Position', hint: 'Filled — due date = time stop' },
  { key: 'closed', label: 'Closed', hint: 'Done' },
];
const DUE = ['All', 'Overdue', 'Due 24h', 'No date'];

export default function Board({ data, tickers, onEdit, onNew }) {
  const [q, setQ] = useState('');
  const [side, setSide] = useState('all');
  const [due, setDue] = useState('All');
  const [sort, setSort] = useState('due');
  const [dragId, setDragId] = useState(null);
  const [over, setOver] = useState(null);

  const filtered = useMemo(() => {
    let r = data.setups;
    if (q) r = r.filter((s) => s.symbol.includes(q.toUpperCase()) || (s.notes || '').toLowerCase().includes(q.toLowerCase()));
    if (side !== 'all') r = r.filter((s) => s.side === side);
    if (due !== 'All') r = r.filter((s) => {
      const d = fmtDue(s.due_at);
      if (due === 'No date') return !d;
      if (due === 'Overdue') return d?.overdue && s.stage !== 'closed';
      return d?.soon;
    });
    const key = sort === 'due' ? (s) => (s.due_at ? new Date(s.due_at).getTime() : 9e15) : (s) => -new Date(s.created_at).getTime();
    return [...r].sort((a, b) => key(a) - key(b));
  }, [data.setups, q, side, due, sort]);

  const move = (id, stage) => {
    const s = data.setups.find((x) => x.id === id);
    if (!s || s.stage === stage) return;
    const patch = { stage, ...(stage === 'closed' ? { closed_at: new Date().toISOString() } : {}) };
    if (stage === 'closed' && s.exit_price == null) {
      const px = tickers[s.symbol]?.price;
      if (px) Object.assign(patch, closeOut(s, px, data.strategy));
    }
    if (stage === 'in_position' && !s.filled_at) Object.assign(patch, { filled_at: new Date().toISOString(), initial_stop: s.initial_stop ?? s.stop_loss });
    data.updateSetup(id, patch);
  };

  const totalPnl = data.setups.filter((s) => s.stage === 'closed').reduce((a, s) => a + (+s.pnl || 0), 0);

  return (
    <div>
      <div className="board-head">
        <div>
          <h2>Trade Board</h2>
          <div className="muted small">{data.setups.length} setups · Realised P&L <b className={totalPnl >= 0 ? 'up' : 'down'}>{fmtUsd(totalPnl)}</b></div>
        </div>
        <button className="btn primary" onClick={() => onNew({})}>+ New setup</button>
      </div>
      <div className="filters card">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search symbol or notes" />
        <div className="chips">
          {['all', 'long', 'short'].map((s) => <button key={s} className={`chip ${side === s ? 'on' : ''}`} onClick={() => setSide(s)}>{s === 'all' ? 'All sides' : s === 'long' ? 'Long' : 'Short'}</button>)}
        </div>
        <div className="chips">
          {DUE.map((d) => <button key={d} className={`chip ${due === d ? 'on' : ''}`} onClick={() => setDue(d)}>{d}</button>)}
        </div>
        <select value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="due">Sort: due date</option>
          <option value="new">Sort: newest</option>
        </select>
      </div>
      <div className="board">
        {STAGES.map((st, si) => {
          const cards = filtered.filter((s) => s.stage === st.key);
          return (
            <div key={st.key} className={`column ${over === st.key ? 'over' : ''}`}
              onDragOver={(e) => { e.preventDefault(); setOver(st.key); }}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => { e.preventDefault(); setOver(null); move(dragId, st.key); setDragId(null); }}>
              <div className="col-head"><b>{st.label}</b><span className="count">{cards.length}</span></div>
              <div className="muted small col-hint">{st.hint}</div>
              {cards.map((s) => (
                <SetupCard key={s.id} s={s} price={tickers[s.symbol]?.price} strategy={data.strategy}
                  onDragStart={() => setDragId(s.id)} onClick={() => onEdit(s)}
                  onNext={si < STAGES.length - 1 ? () => move(s.id, STAGES[si + 1].key) : null} />
              ))}
              {!cards.length && <div className="empty">Drop cards here</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Gross P&L (no fees) — used for quick estimates. */
export function calcPnl(s, exit) {
  if (!s.quantity || !s.limit_price) return null;
  const d = s.side === 'long' ? exit - s.limit_price : s.limit_price - exit;
  return +(d * s.quantity).toFixed(2);
}

function SetupCard({ s, price, strategy, onDragStart, onClick, onNext }) {
  const due = fmtDue(s.due_at);
  const rr = s.limit_price && s.stop_loss && s.take_profit && !s.trail_from_r && s.trail_from_r !== 0 ? Math.abs(s.take_profit - s.limit_price) / Math.abs(s.limit_price - s.stop_loss) : null;
  const live = s.stage === 'in_position' && price && s.quantity ? closeOut(s, price, strategy) : null;
  return (
    <div className={`setup ${s.side}`} draggable onDragStart={onDragStart} onClick={onClick}>
      <div className="row between">
        <div className="row gap-s"><b>{baseAsset(s.symbol)}</b><span className={`badge sm ${s.side}`}>{s.side === 'long' ? 'LONG' : 'SHORT'}</span><span className="tag">{s.leverage}x</span>{s.is_paper !== false && <span className="mode-tag paper sm">PAPER</span>}</div>
        <span className="muted small">{s.timeframe}</span>
      </div>
      <div className="lv">
        {s.trigger_price && <span>Trig <b>{fmtPrice(+s.trigger_price)}</b></span>}
        <span>Limit <b>{fmtPrice(s.limit_price)}</b></span>
        <span>SL <b className="down">{fmtPrice(s.stop_loss)}</b></span>
        {s.tp1 ? <span>TP1 <b className="up">{fmtPrice(+s.tp1)}</b>{s.tp1_hit ? ' ✓' : ''}</span>
          : s.take_profit ? <span>TP <b className="up">{fmtPrice(s.take_profit)}</b></span>
          : <span>Exit <b className="up">trail {s.trail_mult}× ATR</b></span>}
      </div>
      {!s.tp1 && s.trail_from_r != null && s.stage === 'in_position' && +s.stop_loss !== +(s.initial_stop ?? s.stop_loss) && <div className="small up">Trailing stop at {fmtPrice(+s.stop_loss)}</div>}
      {s.tp1_hit && s.stage === 'in_position' && <div className="small up">TP1 taken · stop at {+s.stop_loss === +s.limit_price ? 'breakeven' : `${fmtPrice(+s.stop_loss)} (trailing)`}</div>}
      <div className="row between small">
        <span className="muted">{rr ? `R:R 1:${rr.toFixed(1)}` : ''}{price ? ` · now ${fmtPrice(price)}` : ''}</span>
        {live && <b className={live.pnl >= 0 ? 'up' : 'down'}>{fmtUsd(live.pnl)}{live.r_multiple != null ? ` · ${live.r_multiple >= 0 ? '+' : ''}${live.r_multiple.toFixed(2)}R` : ''}</b>}
        {s.stage === 'closed' && s.pnl != null && <b className={s.pnl >= 0 ? 'up' : 'down'}>{fmtUsd(+s.pnl)}{s.r_multiple != null ? ` · ${+s.r_multiple >= 0 ? '+' : ''}${(+s.r_multiple).toFixed(2)}R` : ''}</b>}
      </div>
      <div className="row between">
        {s.hold_minutes ? <span className="tag" title="Max holding time after fill">⏱ {fmtDuration(s.hold_minutes * 60000)}</span> : null}
        {due ? <span className={`due ${due.overdue && s.stage !== 'closed' ? 'overdue' : due.soon ? 'soon' : ''}`}>📅 {due.label}</span> : <span className="due">No due date</span>}
        {onNext && <button className="next" title="Move to next stage" onClick={(e) => { e.stopPropagation(); onNext(); }}>→</button>}
      </div>
    </div>
  );
}
