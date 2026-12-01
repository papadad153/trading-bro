import { useState } from 'react';
import { fmtPrice, fmtPct, fmtCompact, baseAsset } from '../lib/format.js';

const FILTERS = ['All', 'Gainers', 'Losers', 'Volume'];

export default function MarketsList({ data, tickers, symbol, setSymbol }) {
  const [filter, setFilter] = useState('All');
  const [adding, setAdding] = useState('');
  const [err, setErr] = useState('');

  let rows = data.watchlist.map((w) => ({ ...w, t: tickers[w.symbol] }));
  if (filter === 'Gainers') rows = rows.filter((r) => r.t?.changePct > 0).sort((a, b) => b.t.changePct - a.t.changePct);
  if (filter === 'Losers') rows = rows.filter((r) => r.t?.changePct < 0).sort((a, b) => a.t.changePct - b.t.changePct);
  if (filter === 'Volume') rows = [...rows].sort((a, b) => (b.t?.volume || 0) - (a.t?.volume || 0));

  const add = async (e) => {
    e.preventDefault(); setErr('');
    let s = adding.trim().toUpperCase(); if (!s) return;
    if (!/USDT$/.test(s)) s += 'USDT';
    if (Object.keys(tickers).length && !tickers[s]) return setErr(`${s} not found on futures`);
    try { await data.addSymbol(s); setAdding(''); } catch (e2) { setErr(e2.message); }
  };

  return (
    <div className="card">
      <div className="card-title row between">Markets <span className="muted small">USDT perps</span></div>
      <div className="chips">
        {FILTERS.map((f) => <button key={f} className={`chip ${filter === f ? 'on' : ''}`} onClick={() => setFilter(f)}>{f}</button>)}
      </div>
      <div className="market-list">
        {rows.map((r) => (
          <div key={r.id} className={`market-row ${r.symbol === symbol ? 'sel' : ''}`} onClick={() => setSymbol(r.symbol)}>
            <div className="coin">{baseAsset(r.symbol).slice(0, 4)}</div>
            <div className="grow">
              <div className="row gap-s"><b>{baseAsset(r.symbol)}</b><span className="tag">PERP</span></div>
              <div className="muted small">{fmtCompact(r.t?.volume)} Vol</div>
            </div>
            <div className="right">
              <div>${fmtPrice(r.t?.price)}</div>
              <div className={r.t?.changePct >= 0 ? 'up small' : 'down small'}>{fmtPct(r.t?.changePct)}</div>
            </div>
            <button className="x" title="Remove" onClick={(e) => { e.stopPropagation(); data.removeSymbol(r.id); }}>×</button>
          </div>
        ))}
        {!rows.length && <div className="muted small pad">No markets match this filter.</div>}
      </div>
      <form className="row gap" onSubmit={add}>
        <input value={adding} onChange={(e) => setAdding(e.target.value)} placeholder="Add symbol e.g. DOGE" />
        <button className="btn ghost">Add</button>
      </form>
      {err && <div className="error small">{err}</div>}
    </div>
  );
}
