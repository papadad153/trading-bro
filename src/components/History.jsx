import { useMemo, useState } from 'react';
import { fmtPrice, fmtMoney as fmtUsd, fmtSgt, baseAsset } from '../lib/format.js';
import { fmtDuration } from '../lib/signals.js';
import { tradeR } from '../lib/risk.js';

const SGT = 8 * 3600e3;
const DAY = 864e5;

// --- SGT calendar helpers (device-timezone independent) ---
const sgt = (t) => new Date(t + SGT); // read with getUTC* to get SGT fields
const startOfSgtDay = (t) => { const d = sgt(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - SGT; };

const RANGES = [
  { key: 'today', label: 'Today', from: (n) => startOfSgtDay(n) },
  { key: '7d', label: '7 days', from: (n) => startOfSgtDay(n) - 6 * DAY },
  { key: '30d', label: '30 days', from: (n) => startOfSgtDay(n) - 29 * DAY },
  { key: '1y', label: '1 year', from: (n) => startOfSgtDay(n) - 364 * DAY },
  { key: 'all', label: 'All time', from: () => 0 },
];

const GROUPS = {
  day: { label: 'Day', key: (t) => { const d = sgt(t); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`; },
    name: (t) => fmtSgt(t, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) },
  week: { label: 'Week', key: (t) => { const s = startOfSgtDay(t); const dow = (sgt(s).getUTCDay() + 6) % 7; return String(s - dow * DAY); },
    name: (t) => { const s = startOfSgtDay(t); const mon = s - ((sgt(s).getUTCDay() + 6) % 7) * DAY; return `${fmtSgt(mon, { day: 'numeric', month: 'short' })} – ${fmtSgt(mon + 6 * DAY, { day: 'numeric', month: 'short', year: 'numeric' })}`; } },
  month: { label: 'Month', key: (t) => { const d = sgt(t); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; },
    name: (t) => fmtSgt(t, { month: 'long', year: 'numeric' }) },
  year: { label: 'Year', key: (t) => String(sgt(t).getUTCFullYear()), name: (t) => fmtSgt(t, { year: 'numeric' }) },
};

const SORTS = {
  newest: (a, b) => b.closedMs - a.closedMs,
  oldest: (a, b) => a.closedMs - b.closedMs,
  best: (a, b) => (b.pnl ?? -Infinity) - (a.pnl ?? -Infinity),
  worst: (a, b) => (a.pnl ?? Infinity) - (b.pnl ?? Infinity),
};

function enrich(s) {
  const entry = +s.limit_price || null, exit = s.exit_price != null ? +s.exit_price : null;
  const dir = s.side === 'long' ? 1 : -1;
  const movePct = entry && exit ? ((exit - entry) / entry) * 100 * dir : null;
  const openedMs = new Date(s.filled_at || s.created_at).getTime();
  const closedMs = new Date(s.closed_at || s.updated_at).getTime();
  const pnl = s.pnl != null ? +s.pnl : null;
  return { ...s, r: tradeR(s), entry, exit, movePct, roePct: movePct != null ? movePct * (s.leverage || 1) : null, openedMs, closedMs, pnl,
    result: pnl == null ? 'flat' : pnl > 0 ? 'win' : pnl < 0 ? 'loss' : 'flat' };
}

export default function History({ data }) {
  const [range, setRange] = useState('30d');
  const [group, setGroup] = useState('day');
  const [side, setSide] = useState('all');
  const [result, setResult] = useState('all');
  const [sym, setSym] = useState('all');
  const [sort, setSort] = useState('newest');
  const [period, setPeriod] = useState(null); // selected group key
  const [mode, setMode] = useState('all'); // all | paper | live
  const [dim, setDim] = useState('symbol');

  const closed = useMemo(() => data.setups.filter((s) => s.stage === 'closed').map(enrich), [data.setups]);
  const symbols = useMemo(() => [...new Set(closed.map((t) => t.symbol))].sort(), [closed]);

  const inRange = useMemo(() => {
    const from = RANGES.find((r) => r.key === range).from(Date.now());
    return closed.filter((t) => t.closedMs >= from && (side === 'all' || t.side === side) && (sym === 'all' || t.symbol === sym)
      && (mode === 'all' || (mode === 'paper' ? t.is_paper !== false : t.is_paper === false)));
  }, [closed, range, side, sym, mode]);

  const periods = useMemo(() => {
    const g = GROUPS[group], m = new Map();
    for (const t of inRange) {
      const k = g.key(t.closedMs);
      const p = m.get(k) || { key: k, name: g.name(t.closedMs), sortMs: t.closedMs, trades: 0, wins: 0, losses: 0, pnl: 0 };
      p.trades++; if (t.result === 'win') p.wins++; if (t.result === 'loss') p.losses++;
      p.pnl += t.pnl || 0; p.sortMs = Math.max(p.sortMs, t.closedMs);
      m.set(k, p);
    }
    return [...m.values()].sort((a, b) => b.sortMs - a.sortMs);
  }, [inRange, group]);

  const rows = useMemo(() => {
    const g = GROUPS[group];
    return inRange
      .filter((t) => (result === 'all' || t.result === result) && (!period || g.key(t.closedMs) === period))
      .sort(SORTS[sort]);
  }, [inRange, result, period, group, sort]);

  const st = useMemo(() => {
    const wins = rows.filter((t) => t.result === 'win'), losses = rows.filter((t) => t.result === 'loss');
    const sum = (a) => a.reduce((x, t) => x + (t.pnl || 0), 0);
    const grossW = sum(wins), grossL = Math.abs(sum(losses));
    const rs = rows.map((t) => t.r).filter((r) => r != null);
    return {
      expR: rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : null, totalR: rs.reduce((a, b) => a + b, 0),
      n: rows.length, net: sum(rows), wins: wins.length, losses: losses.length,
      winRate: wins.length + losses.length ? Math.round((wins.length / (wins.length + losses.length)) * 100) : null,
      avgWin: wins.length ? grossW / wins.length : null, avgLoss: losses.length ? -grossL / losses.length : null,
      pf: grossL ? grossW / grossL : null,
      best: rows.reduce((b, t) => (t.pnl != null && (b == null || t.pnl > b.pnl) ? t : b), null),
      worst: rows.reduce((b, t) => (t.pnl != null && (b == null || t.pnl < b.pnl) ? t : b), null),
    };
  }, [rows]);

  const maxAbs = Math.max(1, ...periods.map((p) => Math.abs(p.pnl)));
  const selName = period && periods.find((p) => p.key === period)?.name;

  return (
    <div>
      <div className="board-head">
        <div><h2>History</h2><div className="muted small">Closed trades · all times in SGT</div></div>
      </div>

      <div className="filters card">
        <div className="chips">{RANGES.map((r) => <button key={r.key} className={`chip ${range === r.key ? 'on' : ''}`} onClick={() => { setRange(r.key); setPeriod(null); }}>{r.label}</button>)}</div>
        <div className="seg seg-sm">{Object.entries(GROUPS).map(([k, g]) => <button key={k} className={`seg-btn ${group === k ? 'on' : ''}`} onClick={() => { setGroup(k); setPeriod(null); }}>By {g.label}</button>)}</div>
        <select value={sym} onChange={(e) => setSym(e.target.value)}><option value="all">All symbols</option>{symbols.map((s) => <option key={s} value={s}>{baseAsset(s)}</option>)}</select>
        <div className="chips">
          {[['all', 'All sides'], ['long', 'Long'], ['short', 'Short']].map(([k, l]) => <button key={k} className={`chip ${side === k ? 'on' : ''}`} onClick={() => setSide(k)}>{l}</button>)}
        </div>
        <div className="chips">
          {[['all', 'Paper + live'], ['paper', 'Paper'], ['live', 'Live']].map(([k, l]) => <button key={k} className={`chip ${mode === k ? 'on' : ''}`} onClick={() => setMode(k)}>{l}</button>)}
        </div>
        <div className="chips">
          {[['all', 'All results'], ['win', 'Profit'], ['loss', 'Loss']].map(([k, l]) => <button key={k} className={`chip ${result === k ? 'on' : ''}`} onClick={() => setResult(k)}>{l}</button>)}
        </div>
        <select value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
          <option value="best">Biggest profit</option><option value="worst">Biggest loss</option>
        </select>
      </div>

      <div className="stats">
        <Stat label="Net P&L" value={fmtUsd(st.net)} cls={st.net >= 0 ? 'up' : 'down'} />
        <Stat label="Trades" value={st.n} sub={`${st.wins} profit · ${st.losses} loss`} />
        <Stat label="Win rate" value={st.winRate != null ? `${st.winRate}%` : '—'} />
        <Stat label="Expectancy" value={st.expR != null ? `${st.expR >= 0 ? '+' : ''}${st.expR.toFixed(2)}R` : '—'} cls={st.expR >= 0 ? 'up' : 'down'} sub={`${st.totalR >= 0 ? '+' : ''}${st.totalR.toFixed(1)}R total`} />
        <Stat label="Avg profit / loss" value={<><span className="up">{fmtUsd(st.avgWin)}</span> / <span className="down">{fmtUsd(st.avgLoss)}</span></>} />
        <Stat label="Profit factor" value={st.pf != null ? st.pf.toFixed(2) : '—'} sub="gross profit ÷ gross loss" />
        <Stat label="Best / worst" value={<><span className="up">{fmtUsd(st.best?.pnl)}</span> / <span className="down">{fmtUsd(st.worst?.pnl)}</span></>} />
      </div>

      <div className="history-grid">
        <div className="card periods">
          <div className="card-title">P&L by {GROUPS[group].label.toLowerCase()}</div>
          {periods.map((p) => (
            <button key={p.key} className={`period ${period === p.key ? 'sel' : ''}`} onClick={() => setPeriod(period === p.key ? null : p.key)}>
              <div className="row between"><span>{p.name}</span><b className={p.pnl >= 0 ? 'up' : 'down'}>{fmtUsd(p.pnl)}</b></div>
              <div className="pbar"><div className={p.pnl >= 0 ? 'pos' : 'neg'} style={{ width: `${(Math.abs(p.pnl) / maxAbs) * 100}%` }} /></div>
              <div className="muted small">{p.trades} trade{p.trades > 1 ? 's' : ''} · {p.wins}W / {p.losses}L</div>
            </button>
          ))}
          {!periods.length && <div className="muted small pad">No closed trades in this range.</div>}
        </div>

        <div className="card trades">
          <div className="card-title row between">
            <span>{selName ? `Trades · ${selName}` : 'Trades'} <span className="muted small">({rows.length})</span></span>
            {period && <button className="btn ghost sm" onClick={() => setPeriod(null)}>Show all periods</button>}
          </div>
          <div className="table-wrap">
            <table className="htable">
              <thead><tr>
                <th>Closed (SGT)</th><th>Symbol</th><th>Side</th><th className="r">Entry</th><th className="r">Exit</th>
                <th className="r">Move</th><th className="r">P&L</th><th className="r">R</th><th>Opened (SGT)</th><th className="r">Held</th>
              </tr></thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id} className={t.result}>
                    <td>{fmtSgt(t.closedMs, { day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })}</td>
                    <td><b>{baseAsset(t.symbol)}</b> <span className="muted small">{t.timeframe} · {t.leverage}x</span></td>
                    <td><span className={`badge sm ${t.side}`}>{t.side === 'long' ? 'LONG' : 'SHORT'}</span></td>
                    <td className="r">{fmtPrice(t.entry)}</td>
                    <td className="r">{fmtPrice(t.exit)}</td>
                    <td className={`r ${t.movePct >= 0 ? 'up' : 'down'}`}>{t.movePct != null ? `${t.movePct >= 0 ? '+' : ''}${t.movePct.toFixed(2)}%` : '—'}
                      {t.roePct != null && <div className="muted small">ROE {t.roePct >= 0 ? '+' : ''}{t.roePct.toFixed(1)}%</div>}</td>
                    <td className={`r ${t.result === 'win' ? 'up' : t.result === 'loss' ? 'down' : ''}`}><b>{fmtUsd(t.pnl)}</b>
                      <div className="small">{t.result === 'win' ? 'Profit' : t.result === 'loss' ? 'Loss' : '—'}</div></td>
                    <td className={`r ${t.r > 0 ? 'up' : t.r < 0 ? 'down' : ''}`}>{t.r != null ? `${t.r >= 0 ? '+' : ''}${t.r.toFixed(2)}R` : '—'}
                      {t.mfe_r != null && <div className="muted small">best {(+t.mfe_r).toFixed(1)} · worst {(+t.mae_r).toFixed(1)}</div>}</td>
                    <td className="muted">{fmtSgt(t.openedMs, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })}</td>
                    <td className="r muted">{t.closedMs > t.openedMs ? fmtDuration(t.closedMs - t.openedMs) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length && <div className="muted small pad">No trades match these filters.</div>}
          </div>
        </div>
      </div>
      <Breakdown rows={rows} dim={dim} setDim={setDim} />
    </div>
  );
}

const DIMS = {
  symbol: ['Coin', (t) => baseAsset(t.symbol)],
  timeframe: ['Timeframe', (t) => t.timeframe],
  side: ['Side', (t) => t.side.toUpperCase()],
  hour: ['Entry hour (SGT)', (t) => `${fmtSgt(t.openedMs, { hour: '2-digit', hour12: false })}:00`],
  weekday: ['Weekday (SGT)', (t) => fmtSgt(t.openedMs, { weekday: 'short' })],
  score: ['Signal score', (t) => (t.score == null ? 'Manual' : `${Math.floor(t.score / 10) * 10}–${Math.floor(t.score / 10) * 10 + 9}`)],
  mode: ['Paper / live', (t) => (t.is_paper === false ? 'Live' : 'Paper')],
};

export function Breakdown({ rows, dim, setDim }) {
  const [label, keyFn] = DIMS[dim];
  const groups = new Map();
  rows.forEach((t) => { const k = keyFn(t); const g = groups.get(k) || []; g.push(t); groups.set(k, g); });
  const list = [...groups.entries()].map(([k, ts]) => {
    const rs = ts.map((t) => t.r).filter((r) => r != null), w = ts.filter((t) => t.result === 'win').length;
    return { k, n: ts.length, win: Math.round((w / ts.length) * 100), expR: rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : null, totR: rs.reduce((a, b) => a + b, 0), pnl: ts.reduce((a, t) => a + (t.pnl || 0), 0) };
  }).sort((a, b) => (dim === 'hour' || dim === 'score' ? a.k.localeCompare(b.k) : b.totR - a.totR));
  return (
    <div className="card">
      <div className="card-title row between"><span>What's working</span>
        <select value={dim} onChange={(e) => setDim(e.target.value)} style={{ width: 'auto' }}>{Object.entries(DIMS).map(([k, [l]]) => <option key={k} value={k}>By {l.toLowerCase()}</option>)}</select>
      </div>
      <div className="table-wrap"><table className="htable"><thead><tr><th>{label}</th><th className="r">Trades</th><th className="r">Win rate</th><th className="r">Expectancy</th><th className="r">Total R</th><th className="r">P&L</th></tr></thead>
        <tbody>{list.map((g) => (
          <tr key={g.k} className={g.totR > 0 ? 'win' : g.totR < 0 ? 'loss' : ''}><td><b>{g.k}</b></td><td className="r">{g.n}</td><td className="r">{g.win}%</td>
            <td className={`r ${g.expR >= 0 ? 'up' : 'down'}`}>{g.expR != null ? `${g.expR >= 0 ? '+' : ''}${g.expR.toFixed(2)}R` : '—'}</td>
            <td className={`r ${g.totR >= 0 ? 'up' : 'down'}`}>{g.totR >= 0 ? '+' : ''}{g.totR.toFixed(1)}R</td>
            <td className={`r ${g.pnl >= 0 ? 'up' : 'down'}`}>{fmtUsd(g.pnl)}</td></tr>))}
        </tbody></table>
        {!list.length && <div className="muted small pad">No trades.</div>}
      </div>
      <p className="muted small">Cut what loses money over 30+ trades; keep what works. Small samples are noise.</p>
    </div>
  );
}

function Stat({ label, value, sub, cls = '' }) {
  return <div className="card stat"><label>{label}</label><b className={cls}>{value}</b>{sub && <div className="muted small">{sub}</div>}</div>;
}
