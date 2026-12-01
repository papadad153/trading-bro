import { useEffect, useMemo, useRef, useState } from 'react';
import { createChart } from 'lightweight-charts';
import { fetchHistory, TIMEFRAMES, tfMs, getProvider, SOURCES } from '../lib/market.js';
import { HTF, withDefaults, holdStatsFromTrades, fmtDuration } from '../lib/signals.js';
import { runBacktest, metrics, calibrate, splitIsOos, gradeStrategy, fmtPf, GRADE_RULES } from '../lib/backtest.js';
import { GRADE_RANK } from '../lib/risk.js';
import { baseAsset, fmtSgt, fmtPrice, chartTick, chartTime } from '../lib/format.js';

const BAR_OPTIONS = [1000, 3000, 5000, 10000];
const fmtR = (r) => (r == null || isNaN(r) ? '—' : `${r >= 0 ? '+' : ''}${r.toFixed(2)}R`);
const stripCurve = ({ curve, ...m }) => m;

export default function Backtest({ data }) {
  const p = data.profile || {};
  const [symbols, setSymbols] = useState(() => data.watchlist.slice(0, 3).map((w) => w.symbol));
  const [tf, setTf] = useState(p.default_timeframe || '15m');
  const [bars, setBars] = useState(3000);
  const [weekend, setWeekend] = useState(!!p.weekend_filter);
  const [engine, setEngine] = useState(data.strategy?.engine || 'v2');
  const [minScore, setMinScore] = useState(+(data.strategy?.min_score ?? 70));
  useEffect(() => { setMinScore(+(data.strategy?.min_score ?? 70)); }, [data.strategy?.min_score]);
  useEffect(() => { setEngine(data.strategy?.engine || 'v2'); }, [data.strategy?.engine]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({});
  const [result, setResult] = useState(null);
  const [err, setErr] = useState('');
  const riskPct = +p.risk_per_trade_pct || 1;

  useEffect(() => { if (!symbols.length && data.watchlist.length) setSymbols(data.watchlist.slice(0, 3).map((w) => w.symbol)); }, [data.watchlist]); // eslint-disable-line

  const run = async () => {
    setRunning(true); setErr(''); setResult(null); setProgress({});
    const s = withDefaults({ ...data.strategy, engine, min_score: minScore });
    const ltfMs = tfMs(tf), htfKey = HTF[tf], htfMs = htfKey ? tfMs(htfKey) : null;
    const per = [];
    try {
      for (const sym of symbols) {
        const upd = (msg) => setProgress((x) => ({ ...x, [sym]: msg }));
        upd('Loading history…');
        const candles = await fetchHistory(sym, tf, bars, (n, t) => upd(`Loading ${n}/${t} candles`));
        const htfCandles = htfKey && s.engine !== 'classic' ? await fetchHistory(sym, htfKey, Math.ceil((bars * ltfMs) / htfMs) + 80) : null;
        upd('Simulating…');
        await new Promise((r) => setTimeout(r, 0));
        const bt = runBacktest({ candles, htfCandles, ltfMs, htfMs, strategy: s, weekendFilter: weekend });
        const span = bt.to - bt.from;
        const m = metrics(bt.trades, riskPct, span);
        const { is, oos } = splitIsOos(bt.trades);
        const mOos = metrics(oos, riskPct), mIs = metrics(is, riskPct);
        const g = gradeStrategy(m, mOos);
        const cal = calibrate(bt.trades, s.min_score);
        per.push({ symbol: sym, trades: bt.trades.map((t) => ({ ...t, symbol: sym })), m, mIs, mOos, g, cal, from: bt.from, to: bt.to, candles: candles.length });
        upd(`Done · ${bt.trades.length} trades · grade ${g.grade}`);
        data.saveBacktest({
          symbol: sym, timeframe: tf, bars: candles.length, source: getProvider(),
          params: { ...s, weekend_filter: weekend, risk_pct: riskPct, htf: s.engine === 'classic' ? null : htfKey },
          metrics: { ...stripCurve(m), hold: holdStatsFromTrades(bt.trades), from: bt.from, to: bt.to },
          oos_metrics: stripCurve(mOos), calibration: cal, grade: g.grade,
        }).catch(() => {});
      }
      const all = per.flatMap((x) => x.trades).sort((a, b) => a.exitTime - b.exitTime);
      const from = Math.min(...per.map((x) => x.from)), to = Math.max(...per.map((x) => x.to));
      const m = metrics(all, riskPct, to - from);
      const { is, oos } = splitIsOos(all);
      const mOos = metrics(oos, riskPct), mIs = metrics(is, riskPct);
      setResult({ per, all, m, mIs, mOos, g: gradeStrategy(m, mOos), cal: calibrate(all, s.min_score), minScore: s.min_score, minGrade: p.min_market_grade === undefined ? 'B' : p.min_market_grade, hold: holdStatsFromTrades(all), from, to, tf, source: getProvider(), engine: s.engine });
    } catch (e) { setErr(`Could not load market data: ${e.message}`); }
    setRunning(false);
  };

  const toggleSym = (s) => setSymbols((x) => (x.includes(s) ? x.filter((y) => y !== s) : [...x, s]));
  const latestSaved = useMemo(() => data.backtests.slice(0, 12), [data.backtests]);

  return (
    <div>
      <div className="board-head">
        <div><h2>Backtest</h2><div className="muted small">Test the exact live rules on past data — with fees, slippage and funding</div></div>
      </div>

      <div className="card bt-controls">
        <div><label>Symbols</label>
          <div className="chips">{data.watchlist.map((w) => <button key={w.id} className={`chip ${symbols.includes(w.symbol) ? 'on' : ''}`} onClick={() => toggleSym(w.symbol)}>{baseAsset(w.symbol)}</button>)}</div>
        </div>
        <div><label>Timeframe</label>
          <div className="chips">{TIMEFRAMES.map((t) => <button key={t.key} className={`chip ${tf === t.key ? 'on' : ''}`} onClick={() => setTf(t.key)}>{t.label}</button>)}</div>
        </div>
        <div><label>History</label>
          <div className="chips">{BAR_OPTIONS.map((b) => <button key={b} className={`chip ${bars === b ? 'on' : ''}`} onClick={() => setBars(b)}>{b.toLocaleString()} candles</button>)}</div>
          <div className="muted small">≈ {fmtDuration(bars * tfMs(tf))} of {TIMEFRAMES.find((t) => t.key === tf)?.label} data{HTF[tf] && engine !== 'classic' ? ` · trend filter on ${TIMEFRAMES.find((t) => t.key === HTF[tf])?.label}` : ''}</div>
        </div>
        <div><label>Strategy</label>
          <div className="chips">{[['v3', 'v3 — 4H trend rider'], ['v2', 'v2 — filtered'], ['classic', 'Classic — original']].map(([k, l]) => <button key={k} className={`chip ${engine === k ? 'on' : ''}`} onClick={() => setEngine(k)}>{l}{(data.strategy?.engine || 'v2') === k ? ' · active' : ''}</button>)}</div>
        </div>
        <div><label>Minimum score to trade</label>
          <div className="chips">{[60, 70, 75, 80].map((v) => <button key={v} className={`chip ${minScore === v ? 'on' : ''}`} onClick={() => setMinScore(v)}>{v}+{+(data.strategy?.min_score ?? 70) === v ? ' · active' : ''}</button>)}</div>
          <div className="muted small">Only signals scoring at least {minScore} are simulated — the same rule the live app uses.</div>
          {engine === 'v3' && tf !== '4h' && <div className="error small">v3 was researched and tested on 4H. Other timeframes were break-even or worse in research.</div>}
        </div>
        <label className="check"><input type="checkbox" checked={weekend} onChange={(e) => setWeekend(e.target.checked)} /> Skip weekend signals</label>
        <button className="btn primary big" disabled={running || !symbols.length} onClick={run}>{running ? 'Running…' : 'Run backtest'}</button>
        {Object.keys(progress).length > 0 && (
          <div className="progress">{Object.entries(progress).map(([k, v]) => <div key={k}><b>{baseAsset(k)}</b> <span className="muted">{v}</span></div>)}</div>
        )}
        {err && <div className="error small">{err}</div>}
      </div>

      {result && <Results r={result} riskPct={riskPct} />}

      <div className="card">
        <div className="card-title">Saved backtests</div>
        {!latestSaved.length && <div className="muted small">None yet. Results are saved automatically and the latest one per coin/timeframe is used to calibrate live signals.</div>}
        <div className="saved">
          {latestSaved.map((b) => (
            <div key={b.id} className="saved-row">
              <span className={`grade-chip g${b.grade}`}>{b.grade}</span>
              <b>{baseAsset(b.symbol)}</b> <span className="tag">{b.timeframe}</span> <span className="tag">{b.params?.engine === 'classic' ? 'Classic' : b.params?.engine === 'v3' ? 'v3' : 'v2'}</span> <span className="tag">{b.params?.min_score ?? 60}+</span>
              <span className="muted small">{b.metrics?.n ?? 0} trades · {fmtR(b.metrics?.expectancy)} · PF {b.metrics?.profitFactor != null ? fmtPf(b.metrics.profitFactor) : '—'} · DD {b.metrics?.maxDDPct?.toFixed(1) ?? '—'}%</span>
              <span className="muted small grow right">{fmtSgt(b.created_at)} SGT</span>
              <button className="x" onClick={() => data.deleteBacktest(b.id)} title="Delete">×</button>
            </div>
          ))}
        </div>
      </div>
      <p className="muted small disclaimer">Past performance does not guarantee future results. Backtests assume your orders fill at the modelled prices; real fills, outages and liquidity can differ. Forward-test in paper mode before using real money.</p>
    </div>
  );
}

function Results({ r, riskPct }) {
  const { m, mIs, mOos, g } = r;
  const [showN, setShowN] = useState(25);
  return (
    <>
      {r.minGrade && (
        <div className="card tradable-sum">
          <b>Tradable markets ({TIMEFRAMES.find((t) => t.key === r.tf)?.label}, grade {r.minGrade}+ with 30+ trades):</b>{' '}
          {r.per.filter((x) => x.m.n >= 30 && (GRADE_RANK[x.g.grade] ?? -1) >= GRADE_RANK[r.minGrade]).map((x) => baseAsset(x.symbol)).join(', ') || 'none'}
          <span className="muted small"> — live signals now follow these results.</span>
        </div>
      )}
      <div className="bt-top">
        <div className={`card grade-card g${g.grade}`}>
          <div className="grade-letter">{g.grade}{g.provisional ? <sup>*</sup> : ''}</div>
          <div className="muted small">{r.engine === 'classic' ? 'Classic' : r.engine === 'v3' ? 'v3' : 'v2'} strategy grade · score {r.minScore}+ · {r.per.length} coin{r.per.length > 1 ? 's' : ''} · {TIMEFRAMES.find((t) => t.key === r.tf)?.label}</div>
          {g.provisional && <div className="muted small">* Fewer than 30 trades — not statistically reliable yet.</div>}
          <div className="muted small">{fmtSgt(r.from * 1000)} → {fmtSgt(r.to * 1000)} SGT · {SOURCES.find((x) => x.key === r.source)?.label}</div>
        </div>
        <div className="card checks">
          <div className="card-title">{g.nextGrade ? `To reach ${g.nextGrade}` : 'Grade S criteria'}</div>
          {g.checks.map((c) => <div key={c.label} className="check-row"><span className={c.ok ? 'up' : 'down'}>{c.ok ? '✓' : '✗'}</span> {c.label} <b className="right grow">{c.value}</b></div>)}
        </div>
      </div>

      <div className="stats stats-8">
        <Stat label="Trades" value={m.n} sub={m.tradesPerWeek != null ? `${m.tradesPerWeek.toFixed(1)} / week` : ''} />
        <Stat label="Win rate" value={`${m.winRate ?? 0}%`} />
        <Stat label="Expectancy" value={fmtR(m.expectancy)} cls={m.expectancy >= 0 ? 'up' : 'down'} sub="avg result per trade" />
        <Stat label="Profit factor" value={m.n ? fmtPf(m.profitFactor) : '—'} />
        <Stat label={`Return @ ${riskPct}% risk`} value={m.n ? `${m.returnPct.toFixed(1)}%` : '—'} cls={m.returnPct >= 0 ? 'up' : 'down'} sub={m.n ? `${fmtR(m.totalR)} total` : ''} />
        <Stat label="Max drawdown" value={m.n ? `${m.maxDDPct.toFixed(1)}%` : '—'} sub={m.n ? `${m.maxDDR.toFixed(1)}R · ${m.maxLosingStreak} losses in a row` : ''} cls="down" />
        <Stat label="SQN" value={m.n ? m.sqn.toFixed(2) : '—'} sub="system quality (>2 good, >3 excellent)" />
        <Stat label="Costs per trade" value={m.n ? `${m.avgCostR.toFixed(2)}R` : '—'} sub="fees + slippage + funding" />
      </div>

      <div className="bt-grid">
        <div className="card"><div className="card-title">Equity curve (% at {riskPct}% risk per trade)</div><Equity curve={m.curve || []} />
          {r.per.length > 1 && <p className="muted small">Coins are simulated independently and combined in exit order; live exposure caps may skip some overlapping trades.</p>}</div>
        <div className="card">
          <div className="card-title">In-sample vs out-of-sample</div>
          <p className="muted small">First 70% of trades vs the last 30%. A strategy that only works in the first part is over-fitted.</p>
          <table className="htable"><thead><tr><th></th><th className="r">Trades</th><th className="r">Win</th><th className="r">Expectancy</th><th className="r">PF</th><th className="r">Max DD</th></tr></thead>
            <tbody>
              {[['In-sample', mIs], ['Out-of-sample', mOos]].map(([k, x]) => (
                <tr key={k}><td>{k}</td><td className="r">{x.n || 0}</td><td className="r">{x.n ? `${x.winRate}%` : '—'}</td>
                  <td className={`r ${x.expectancy >= 0 ? 'up' : 'down'}`}>{fmtR(x.expectancy)}</td><td className="r">{x.n ? fmtPf(x.profitFactor) : '—'}</td><td className="r">{x.n ? `${x.maxDDPct.toFixed(1)}%` : '—'}</td></tr>
              ))}
            </tbody></table>
          <div className="card-title" style={{ marginTop: 16 }}>Per coin</div>
          <table className="htable"><thead><tr><th>Coin</th><th className="r">Trades</th><th className="r">Win</th><th className="r">Expectancy</th><th className="r">PF</th><th className="r">Grade</th></tr></thead>
            <tbody>{r.per.map((x) => (
              <tr key={x.symbol}><td><b>{baseAsset(x.symbol)}</b></td><td className="r">{x.m.n || 0}</td><td className="r">{x.m.n ? `${x.m.winRate}%` : '—'}</td>
                <td className={`r ${x.m.expectancy >= 0 ? 'up' : 'down'}`}>{fmtR(x.m.expectancy)}</td><td className="r">{x.m.n ? fmtPf(x.m.profitFactor) : '—'}</td>
                <td className="r"><span className={`grade-chip g${x.g.grade}`}>{x.g.grade}</span></td></tr>))}
            </tbody></table>
        </div>
      </div>

      <div className="bt-grid">
        <div className="card">
          <div className="card-title">Confidence calibration</div>
          <p className="muted small">What each signal score actually delivered (trading only scores {r.minScore}+). Live signals show the real win rate for their band.</p>
          <table className="htable"><thead><tr><th>Score</th><th className="r">Trades</th><th className="r">Win rate</th><th className="r">Avg result</th></tr></thead>
            <tbody>{r.cal.map((b) => (
              <tr key={b.lo}><td>{b.lo}–{b.hi}</td><td className="r">{b.n}</td><td className="r">{b.winRate != null ? `${b.winRate}%` : '—'}</td><td className={`r ${b.expR >= 0 ? 'up' : 'down'}`}>{fmtR(b.expR)}</td></tr>))}
            </tbody></table>
        </div>
        <div className="card">
          <div className="card-title">How trades ended</div>
          {Object.entries(m.exits || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
            <div key={k} className="exit-row"><span>{EXIT_LABEL[k] || k}</span><div className="pbar grow"><div className="pos" style={{ width: `${(v / m.n) * 100}%` }} /></div><b>{v}</b></div>
          ))}
          <div className="muted small" style={{ marginTop: 10 }}>
            Avg hold {m.n ? fmtDuration(m.avgBars * tfMs(r.tf)) : '—'} · Avg worst point {m.n ? fmtR(m.avgMae) : '—'} · Avg best point {m.n ? fmtR(m.avgMfe) : '—'}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-title">Trades <span className="muted small">(latest {Math.min(showN, r.all.length)} of {r.all.length})</span></div>
        <div className="table-wrap">
          <table className="htable"><thead><tr><th>Entry (SGT)</th><th>Coin</th><th>Side</th><th className="r">Score</th><th className="r">Entry</th><th className="r">Exit</th><th>Exit reason</th><th className="r">Held</th><th className="r">Result</th></tr></thead>
            <tbody>{r.all.slice(-showN).reverse().map((t, i) => (
              <tr key={i} className={t.r > 0 ? 'win' : 'loss'}>
                <td>{fmtSgt(t.entryTime * 1000, { day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })}</td>
                <td><b>{baseAsset(t.symbol)}</b></td><td><span className={`badge sm ${t.side}`}>{t.side.toUpperCase()}</span></td>
                <td className="r">{t.score}</td><td className="r">{fmtPrice(t.entry)}</td><td className="r">{fmtPrice(t.exit)}</td>
                <td>{EXIT_LABEL[t.exitReason]}</td><td className="r muted">{fmtDuration(t.bars * tfMs(r.tf))}</td>
                <td className={`r ${t.r > 0 ? 'up' : 'down'}`}><b>{fmtR(t.r)}</b></td>
              </tr>))}
            </tbody></table>
        </div>
        {showN < r.all.length && <button className="btn ghost sm" style={{ marginTop: 10 }} onClick={() => setShowN((n) => n + 50)}>Show more</button>}
      </div>
    </>
  );
}

const EXIT_LABEL = { target: 'Take profit (full)', stop: 'Stop loss', breakeven: 'Breakeven (after TP1)', trail: 'Trailing stop (after TP1)', tp1: 'TP1 (full)', time: 'Time stop' };

function Equity({ curve }) {
  const el = useRef(null);
  useEffect(() => {
    if (!el.current || !curve.length) return;
    const chart = createChart(el.current, {
      height: 260, autoSize: true,
      layout: { background: { color: 'transparent' }, textColor: '#9a9aa6' },
      grid: { vertLines: { color: 'rgba(255,255,255,0.04)' }, horzLines: { color: 'rgba(255,255,255,0.04)' } },
      rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false, tickMarkFormatter: chartTick }, localization: { timeFormatter: chartTime },
    });
    const last = curve[curve.length - 1].value;
    const ser = chart.addAreaSeries({ lineColor: last >= 0 ? '#2ec27e' : '#ff3b5c', topColor: last >= 0 ? 'rgba(46,194,126,.25)' : 'rgba(255,59,92,.25)', bottomColor: 'rgba(0,0,0,0)', lineWidth: 2, priceFormat: { type: 'custom', formatter: (v) => `${v.toFixed(1)}%` } });
    const seen = new Set();
    ser.setData(curve.filter((p) => (seen.has(p.time) ? false : seen.add(p.time))).map((p) => ({ time: p.time, value: p.value })));
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [curve]);
  if (!curve.length) return <div className="muted small pad">No trades.</div>;
  return <div ref={el} style={{ height: 260 }} />;
}

function Stat({ label, value, sub, cls = '' }) {
  return <div className="card stat"><label>{label}</label><b className={cls}>{value}</b>{sub && <div className="muted small">{sub}</div>}</div>;
}

export { GRADE_RULES };
