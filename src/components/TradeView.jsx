import { useEffect, useMemo, useRef, useState } from 'react';
import PriceChart from './PriceChart.jsx';
import MarketsList from './MarketsList.jsx';
import { useCandles } from '../hooks/useMarket.js';
import { TIMEFRAMES, SOURCES, tfMs, fetchCandles, fetchFunding } from '../lib/market.js';
import {
  computeIndicators, scanSignals, evaluateBar, positionSize, holdingPlan, holdStatsFromTrades, fmtDuration,
  alignHtfTrend, withDefaults, HTF,
} from '../lib/signals.js';
import { runBacktest } from '../lib/backtest.js';
import { fvg, nearestFvg, orderBlocks, nearestOb } from '../lib/indicators.js';
import { dailyGuard, exposure, liquidation, blackout, fundingWarning, marketStatus } from '../lib/risk.js';
import { fmtPrice, fmtPct, fmtUsd, fmtMoney, baseAsset, fmtSgt } from '../lib/format.js';
import { notify } from '../lib/notify.js';

const INDICATORS = [
  ['ema', 'EMA 9/21'], ['ema200', 'EMA 200'], ['bb', 'Bollinger'], ['vwap', 'VWAP'],
  ['volume', 'Volume'], ['rsi', 'RSI'], ['macd', 'MACD'], ['fvg', 'FVG'], ['fvgFilled', 'Filled FVGs'], ['ob', 'Order blocks'], ['obBroken', 'Broken OBs'], ['signals', 'Signals'],
];
const tfLabel = (k) => TIMEFRAMES.find((t) => t.key === k)?.label;

export default function TradeView({ data, tickers, source, symbol, setSymbol, tf, setTf, onNewSetup, goBacktest }) {
  const { candles, closedTick, loading, error, live, provider } = useCandles(symbol, tf, source);
  const [toggles, setToggles] = useState(() => {
    const d = { ema: true, ema200: true, bb: false, vwap: false, volume: true, rsi: true, macd: false, fvg: true, fvgFilled: false, ob: true, obBroken: false, signals: true };
    try { return { ...d, ...JSON.parse(localStorage.getItem('tb_toggles') || '{}') }; } catch { return d; }
  });
  useEffect(() => { try { localStorage.setItem('tb_toggles', JSON.stringify(toggles)); } catch { /* ignore */ } }, [toggles]);
  const strategy = useMemo(() => withDefaults(data.strategy), [data.strategy]);
  const ltfMs = tfMs(tf), htfKey = HTF[tf], htfMs = htfKey ? tfMs(htfKey) : null;

  // Higher-timeframe candles (refreshed whenever a candle closes)
  const [htf, setHtf] = useState(null);
  useEffect(() => {
    let off = false; setHtf(null);
    if (htfKey) fetchCandles(symbol, htfKey, 300).then((c) => !off && setHtf(c)).catch(() => {});
    return () => { off = true; };
  }, [symbol, htfKey, source]);
  useEffect(() => { if (htfKey && closedTick) fetchCandles(symbol, htfKey, 300).then(setHtf).catch(() => {}); }, [closedTick]); // eslint-disable-line

  // Funding rate (crowding)
  const [funding, setFunding] = useState(null);
  useEffect(() => { setFunding(null); fetchFunding(symbol).then(setFunding); const id = setInterval(() => fetchFunding(symbol).then(setFunding), 5 * 60e3); return () => clearInterval(id); }, [symbol]);

  const ind = useMemo(() => (candles.length ? computeIndicators(candles, strategy) : null), [candles, strategy]);
  // Fair Value Gaps (display only — not used by the signal engine)
  const [fib, setFib] = useState(() => {
    const d = { draw: false, magnet: true, ext: false, selected: null };
    try { return { ...d, ...JSON.parse(localStorage.getItem('tb_fib') || '{}'), draw: false, selected: null }; } catch { return d; }
  });
  useEffect(() => { try { localStorage.setItem('tb_fib', JSON.stringify({ magnet: fib.magnet, ext: fib.ext })); } catch { /* ignore */ } }, [fib.magnet, fib.ext]);
  const symbolFibs = useMemo(() => data.drawings.filter((d) => d.symbol === symbol && d.kind === 'fib'), [data.drawings, symbol]);
  const [fvgAge, setFvgAge] = useState(() => { try { return +(localStorage.getItem('tb_fvg_age') ?? 100); } catch { return 100; } });
  useEffect(() => { try { localStorage.setItem('tb_fvg_age', String(fvgAge)); } catch { /* ignore */ } }, [fvgAge]);
  // fvgAge = max age in candles (0 = no limit): older gaps are hidden from the chart and the summary row
  const fvgAll = useMemo(() => {
    if (!ind) return [];
    const z = fvg(candles, { minAtr: 0.1, atrValues: ind.atr });
    return fvgAge > 0 ? z.filter((x) => candles.length - 1 - x.startIndex <= fvgAge) : z;
  }, [candles, ind, fvgAge]);
  const fvgShown = useMemo(() => {
    const open = fvgAll.filter((z) => z.status !== 'filled').slice(-40);
    return toggles.fvgFilled ? [...fvgAll.filter((z) => z.status === 'filled').slice(-40), ...open] : open;
  }, [fvgAll, toggles.fvgFilled]);
  // Order blocks (display only)
  const [obAge, setObAge] = useState(() => { try { return +(localStorage.getItem('tb_ob_age') ?? 100); } catch { return 100; } });
  useEffect(() => { try { localStorage.setItem('tb_ob_age', String(obAge)); } catch { /* ignore */ } }, [obAge]);
  // obAge = max age in candles of the order-block candle (0 = no limit)
  const obAll = useMemo(() => {
    if (candles.length <= 30) return [];
    const z = orderBlocks(candles, { swing: 10 });
    return obAge > 0 ? z.filter((x) => candles.length - 1 - x.startIndex <= obAge) : z;
  }, [candles, obAge]);
  const obShown = useMemo(() => {
    const act = obAll.filter((z) => z.status !== 'broken');
    const recent = [...act.filter((z) => z.type === 'bull').slice(-8), ...act.filter((z) => z.type === 'bear').slice(-8)];
    return toggles.obBroken ? [...obAll.filter((z) => z.status === 'broken').slice(-20), ...recent] : recent;
  }, [obAll, toggles.obBroken]);
  const closed = useMemo(() => candles.slice(0, -1), [candles.length, candles[0]?.time, closedTick]); // eslint-disable-line
  const htfAligned = useMemo(() => (htf ? alignHtfTrend(closed, ltfMs, htf, htfMs) : null), [closed, htf, ltfMs, htfMs]);
  const scan = useMemo(() => (closed.length > 50 ? scanSignals(closed, strategy, strategy.min_score, htfAligned) : { signals: [], ind: null }), [closed, strategy, htfAligned]);

  const latest = scan.signals[scan.signals.length - 1];
  const fresh = latest && latest.index >= closed.length - 3 ? latest : null;
  const lastIdx = closed.length - 1;
  const now = useMemo(() => (scan.ind && lastIdx > 2 ? evaluateBar(closed, scan.ind, lastIdx, strategy, 0, true) : null), [scan, closed, strategy, lastIdx]);
  const blockedNow = !fresh && now && now.confidence >= strategy.min_score && now.blocked.length ? now : null;
  const htfNow = htfAligned?.[lastIdx];

  // Latest backtest for this coin/timeframe → calibration, grade, holding time
  const p0 = data.profile || {};
  const minGrade = p0.min_market_grade === undefined ? 'B' : p0.min_market_grade;
  const market = useMemo(() => marketStatus(data.backtests, symbol, tf, strategy, minGrade), [data.backtests, symbol, tf, strategy, minGrade]);
  const bt = market.bt;
  const [showAnyway, setShowAnyway] = useState(false);
  useEffect(() => setShowAnyway(false), [symbol, tf]);
  const band = fresh && bt?.calibration?.find((b) => fresh.confidence >= b.lo && fresh.confidence <= b.hi);
  const recentHold = useMemo(() => {
    if (closed.length < 250) return null;
    return holdStatsFromTrades(runBacktest({ candles: closed, htfCandles: htf, ltfMs, htfMs, strategy }).trades);
  }, [closed, htf, strategy, ltfMs, htfMs]);
  const hold = useMemo(() => {
    const h = holdingPlan(ltfMs, bt?.metrics?.hold?.samples >= 5 ? bt.metrics.hold : recentHold);
    return strategy.engine === 'v3' ? { ...h, stopBars: 120, stopMs: 120 * ltfMs } : h; // v3 time stop = 120 candles (as researched)
  }, [bt, recentHold, ltfMs, strategy.engine]);

  // Risk checks
  const p = data.profile || { account_size: 1000, risk_per_trade_pct: 1, default_leverage: 5 };
  const guard = useMemo(() => dailyGuard(data.setups, p), [data.setups, p]);
  const expo = fresh ? exposure(data.setups, p, fresh.side) : null;
  const blk = blackout(Date.now(), data.events, !!p.weekend_filter);
  const liq = fresh ? liquidation({ side: fresh.side, entry: fresh.limit_price, stop: fresh.stop_loss, leverage: +p.default_leverage || 1, mmrPct: +p.mmr_pct || 0.5 }) : null;
  const lev = liq ? Math.min(+p.default_leverage || 1, liq.maxSafe) : +p.default_leverage;
  const fundWarn = fresh ? fundingWarning(fresh.side, funding?.ratePct) : null;
  const hardBlocks = [...(market.ok ? [] : [`Market not tradable: ${market.reason}`]), ...guard.reasons, ...(expo?.reasons || []), ...(blk ? [blk] : [])];

  // Persist + alert on fresh signals
  const [saved, setSaved] = useState(null);
  const lastKey = useRef('');
  useEffect(() => {
    setSaved(null);
    if (!fresh) return;
    const key = `${symbol}-${tf}-${fresh.side}-${fresh.candle_time}`;
    if (key === lastKey.current) return;
    lastKey.current = key;
    const row = {
      symbol, timeframe: tf, side: fresh.side, trigger_price: fresh.trigger_price, limit_price: fresh.limit_price, stop_loss: fresh.stop_loss,
      take_profit: fresh.take_profit, tp1: fresh.tp1, atr: fresh.atr, htf_trend: fresh.htf_trend, adx: fresh.adx != null ? +fresh.adx.toFixed(2) : null,
      confidence: fresh.confidence, reasons: fresh.reasons, hold_minutes: Math.round(hold.stopMs / 60000), setup_type: fresh.setup_type ?? null,
      candle_time: new Date(fresh.candle_time * 1000).toISOString(),
      expires_at: new Date((fresh.candle_time * 1000) + ltfMs * 4).toISOString(),
    };
    const existing = data.signals.find((s) => s.symbol === symbol && s.timeframe === tf && s.side === fresh.side && new Date(s.candle_time).getTime() === fresh.candle_time * 1000);
    if (existing) { setSaved(existing); return; }
    data.saveSignal(row).then((r) => {
      setSaved(r);
      if (fresh.index === closed.length - 1 && market.ok) {
        const opp = data.setups.filter((x) => x.symbol === symbol && x.stage === 'in_position' && x.side !== fresh.side);
        opp.forEach((x) => notify(`EXIT NOW · ${baseAsset(symbol)} ${x.side.toUpperCase()}`,
          `Trend flipped ${fresh.side === 'long' ? 'up' : 'down'} on ${tf}. Close your ${x.side} near ${fmtPrice(fresh.close)} instead of waiting for the stop.`, 'loss'));
        notify(`${fresh.side === 'long' ? 'BUY' : 'SELL'} ${baseAsset(symbol)} · ${tf}${hardBlocks.length ? ' (blocked by risk rules)' : ''}`,
          `${fresh.side === 'long' ? 'Long: buy' : 'Short: sell'} limit @ ${fmtPrice(fresh.limit_price)} · SL ${fmtPrice(fresh.stop_loss)} · TP1 ${fmtPrice(fresh.tp1)}`);
      }
    }).catch(() => {});
  }, [fresh?.candle_time, fresh?.side, symbol, tf]); // eslint-disable-line

  const last = candles[candles.length - 1];
  const tk = tickers[symbol];
  const price = last?.close ?? tk?.price;
  const size = fresh ? positionSize({ accountSize: +p.account_size, riskPct: +p.risk_per_trade_pct, entry: fresh.limit_price, stop: fresh.stop_loss, leverage: lev }) : null;
  const status = saved?.status;
  const openOpp = fresh ? data.setups.filter((x) => x.symbol === symbol && x.stage === 'in_position' && x.side !== fresh.side) : [];
  const [override, setOverride] = useState(false);
  useEffect(() => setOverride(false), [fresh?.candle_time, symbol, tf]);

  const addToBoard = async () => {
    await data.createSetup({
      signal_id: saved?.id ?? null, symbol, timeframe: tf, side: fresh.side, stage: 'limit_set',
      trigger_price: fresh.trigger_price, limit_price: fresh.limit_price, stop_loss: fresh.stop_loss, initial_stop: fresh.stop_loss,
      tp1: fresh.tp1, tp1_pct: fresh.tp1 ? strategy.tp1_pct : 0, take_profit: fresh.take_profit, atr_at_entry: fresh.atr,
      trail_mult: fresh.trail_mult ?? strategy.trail_atr_mult, trail_from_r: fresh.trail_from_r ?? null, setup_type: fresh.setup_type ?? null,
      quantity: size ? +size.qty.toPrecision(6) : null, leverage: lev, score: fresh.confidence, is_paper: p.paper_mode ?? true,
      hold_minutes: Math.round(hold.stopMs / 60000),
      due_at: new Date(Date.now() + ltfMs * 4).toISOString(),
      notes: `${override ? 'OVERRIDE: ' + hardBlocks.join('; ') + '. ' : ''}Hold ${fmtDuration(hold.minMs)}–${fmtDuration(hold.maxMs)}; time stop ${fmtDuration(hold.stopMs)} after fill. ` + fresh.reasons.join(' · '),
    });
    if (saved) await data.updateSignal(saved.id, { status: 'taken' });
  };

  const R = fresh ? Math.abs(fresh.limit_price - fresh.stop_loss) : 0;
  const pctOf = (x) => ((Math.abs(x - fresh.limit_price) / fresh.limit_price) * 100).toFixed(2);

  return (
    <div className="trade-grid">
      <section className="col-main">
        <div className="card price-card">
          <div className="price-head">
            <div>
              <div className="sym">{baseAsset(symbol)}<span className="perp">-PERP</span> <span className="muted small">{symbol}</span></div>
              <div className="big-price">{fmtUsd(price)}</div>
              <div className={tk?.changePct >= 0 ? 'up' : 'down'}>{fmtPct(tk?.changePct)} <span className="muted small">24h</span></div>
            </div>
            <div className="src">
              <div className="live-badge">
                <span className={`dot ${live ? 'on' : ''}`} /> {live ? 'LIVE' : loading ? 'Loading' : 'Offline'}
                {provider && <span className="muted small"> · {SOURCES.find((x) => x.key === provider)?.label}</span>}
              </div>
              <select className="src-select" value={source} onChange={(e) => data.updateProfile({ data_source: e.target.value })} title="Market data source">
                {SOURCES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
              </select>
              {provider && provider !== source && <div className="muted small">{SOURCES.find((x) => x.key === source)?.label} unreachable — using fallback</div>}
            </div>
          </div>
          <div className="context-row">
            {htfKey && <span className={`ctx ${htfNow || ''}`}>{tfLabel(htfKey)} trend: <b>{htfNow ? htfNow.toUpperCase() : '…'}</b></span>}
            {now?.adx != null && <span className={`ctx ${now.adx >= strategy.adx_min ? 'up' : 'flat'}`}>ADX <b>{now.adx.toFixed(0)}</b> {now.adx >= strategy.adx_min ? 'trending' : 'ranging'}</span>}
            {funding && <span className={`ctx ${Math.abs(funding.ratePct) >= 0.03 ? 'warn' : ''}`}>Funding <b>{funding.ratePct >= 0 ? '+' : ''}{funding.ratePct.toFixed(4)}%</b>/8h</span>}
            {bt ? <button className={`ctx grade-ctx g${bt.grade}`} onClick={goBacktest} title="Latest backtest">Backtest grade <b>{bt.grade}</b>{market.stale ? ' · stale' : ''}</button>
              : <button className="ctx" onClick={goBacktest}>Not backtested</button>}
            {!market.off && <span className={`ctx ${market.ok ? 'up' : 'warn'}`}><b>{market.ok ? 'Tradable' : 'Not tradable'}</b></span>}
          </div>
          <div className="pills">
            {TIMEFRAMES.map((t) => (
              <button key={t.key} className={`pill ${tf === t.key ? 'active' : ''}`} onClick={() => setTf(t.key)}>{t.label}</button>
            ))}
          </div>
          <div className="chips">
            {INDICATORS.map(([k, label]) => (
              <button key={k} className={`chip ${toggles[k] ? 'on' : ''}`} onClick={() => setToggles((t) => ({ ...t, [k]: !t[k] }))}>{label}</button>
            ))}
          </div>
          <FibBar data={data} symbol={symbol} tf={tf} fib={fib} setFib={setFib} />
          {error && <div className="error">Market data unavailable: {error}</div>}
          {toggles.fvg && <FvgRow zones={fvgAll} price={candles[candles.length - 1]?.close} age={fvgAge} setAge={setFvgAge} />}
          {toggles.ob && <ObRow zones={obAll} price={candles[candles.length - 1]?.close} age={obAge} setAge={setObAge} />}
          <PriceChart candles={candles} ind={ind} toggles={toggles} history={scan.signals} active={fresh} periods={{ fast: strategy.ema_fast, slow: strategy.ema_slow, trend: strategy.ema_trend }} fvgZones={fvgShown} obZones={obShown}
            fibs={symbolFibs} fibDraw={fib.draw} fibMagnet={fib.magnet} fibExt={fib.ext} fibSelected={fib.selected}
            onFibCreate={async (pts) => { setFib((f) => ({ ...f, draw: false })); const r = await data.addDrawing({ symbol, timeframe: tf, kind: 'fib', ...pts }).catch(() => null); if (r) setFib((f) => ({ ...f, selected: r.id })); }}
            onFibCancel={() => setFib((f) => ({ ...f, draw: false }))} />
        </div>
      </section>

      <aside className="col-side">
        {guard.paused && (
          <div className="card pause-card">
            <b>⏸ Trading paused for today</b>
            <div className="small">{guard.reasons.join(' · ')}. Resumes {fmtSgt(guard.resumesAt, { weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false })} SGT.</div>
          </div>
        )}
        <div className={`card signal-card ${fresh ? fresh.side : 'neutral'}`}>
          <div className="card-title row between">
            <span>Signal · {baseAsset(symbol)} {tfLabel(tf)} <span className="tag">{strategy.engine === 'classic' ? 'Classic' : strategy.engine === 'v3' ? 'v3' : 'v2'}</span></span>
            <span className={`mode-tag ${p.paper_mode ?? true ? 'paper' : 'live'}`}>{p.paper_mode ?? true ? 'PAPER' : 'LIVE'}</span>
          </div>
          {strategy.engine === 'v3' && tf !== '4h' && <div className="blocked-box small">v3 is built for the <b>4H</b> chart. <button className="link" onClick={() => setTf('4h')}>Switch to 4H</button></div>}
          {fresh && !market.ok && !showAnyway ? (
            <>
              <div className="signal-action"><span className="badge neutral">NOT TRADABLE</span><span className="conf muted">{baseAsset(symbol)} {tfLabel(tf)}</span></div>
              <div className="blocked-box">
                <b>A {fresh.side === 'long' ? 'long' : 'short'} signal (score {fresh.confidence}) was found, but this market isn't on your tradable list.</b>
                <ul><li>{market.reason}</li></ul>
                <div className="muted small">You only trade markets graded {minGrade} or better on the latest backtest. Change this in Settings → Risk guardrails.</div>
              </div>
              <div className="row gap">
                <button className="btn primary" onClick={goBacktest}>Backtest {baseAsset(symbol)} {tfLabel(tf)}</button>
                <button className="btn ghost sm" onClick={() => setShowAnyway(true)}>Show signal anyway</button>
              </div>
            </>
          ) : fresh ? (
            <>
              <div className="signal-action">
                <span className={`badge ${fresh.side}`}>{fresh.side === 'long' ? 'BUY LIMIT' : 'SELL LIMIT'}</span>
                <span className="conf">Score {fresh.confidence}</span>
                <span className="muted small">{fmtSgt((fresh.candle_time + ltfMs / 1000) * 1000, { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short', hour12: false })} SGT</span>
              </div>
              <div className="calib">
                {band?.n ? <>Backtested: this score band won <b>{band.winRate}%</b> · avg <b className={band.expR >= 0 ? 'up' : 'down'}>{band.expR >= 0 ? '+' : ''}{band.expR.toFixed(2)}R</b> <span className="muted">({band.n} trades)</span></>
                  : <span className="muted">Score isn't calibrated yet — <button className="link" onClick={goBacktest}>run a backtest</button> to see this band's real win rate.</span>}
              </div>
              <div className="levels">
                <div><label>Trigger price</label><b>{fmtPrice(fresh.trigger_price)}</b></div>
                <div><label>Limit price ({fresh.side === 'long' ? 'buy' : 'sell'})</label><b>{fmtPrice(fresh.limit_price)}</b></div>
                <div><label>Stop loss · 1R</label><b className="down">{fmtPrice(fresh.stop_loss)}</b><span className="muted small"> −{pctOf(fresh.stop_loss)}%</span></div>
                {fresh.tp1 ? <>
                  <div><label>TP1 · take {strategy.tp1_pct}%</label><b className="up">{fmtPrice(fresh.tp1)}</b><span className="muted small"> +{pctOf(fresh.tp1)}%</span></div>
                  <div className="span2"><label>Runner ({100 - strategy.tp1_pct}%)</label>
                    <span className="small">Stop → breakeven at TP1, then trail {strategy.trail_atr_mult}× ATR (≈{fmtPrice(+(strategy.trail_atr_mult * fresh.atr).toPrecision(4))}) behind the {fresh.side === 'long' ? 'high' : 'low'}. Reference target {fmtPrice(fresh.take_profit)} ({strategy.reward_risk}R).</span></div>
                  <div><label>Risk : Reward</label><b>1 : {strategy.tp1_r} → {strategy.reward_risk}+</b></div>
                </> : fresh.take_profit ? <>
                  <div><label>Take profit (100%)</label><b className="up">{fmtPrice(fresh.take_profit)}</b><span className="muted small"> +{pctOf(fresh.take_profit)}%</span></div>
                  <div><label>Risk : Reward</label><b>1 : {strategy.reward_risk}</b></div>
                </> : <>
                  <div className="span2"><label>Exit — trailing stop, no fixed target</label>
                    <span className="small">Trail {fresh.trail_mult}× ATR (≈{fmtPrice(+(fresh.trail_mult * fresh.atr).toPrecision(4))}) behind the {fresh.side === 'long' ? 'highest high' : 'lowest low'}{fresh.trail_from_r > 0 ? ` once the trade is +${fresh.trail_from_r}R` : ' from entry'}. Winners run; time stop {fresh.max_bars} candles.</span></div>
                  <div><label>Setup</label><b>{fresh.setup_type === 'breakout' ? (fresh.side === 'long' ? 'Breakout retest' : 'Breakdown retest') : 'Trend pullback'}</b></div>
                </>}
                <div><label>Size ({p.risk_per_trade_pct}% risk)</label><b>{size ? `${fmtPrice(size.qty)} ${baseAsset(symbol)}` : '—'}</b></div>
                <div><label>Leverage</label><b>{lev}x</b>{lev < +p.default_leverage && <span className="muted small"> (capped from {p.default_leverage}x)</span>}</div>
                <div><label>Margin</label><b>{size ? fmtMoney(size.margin) : '—'}</b></div>
              </div>

              <div className="checklist">
                <div className="card-title small">Pre-trade checklist</div>
                <Check ok={market.ok} label={market.ok ? (market.off ? 'Tradable-market rule off' : `Market graded ${bt.grade} (${bt.metrics?.n} trades)${market.stale ? ' — backtest is stale, re-run' : ''}`) : market.reason} warn={market.ok && market.stale} />
                <Check ok={!guard.paused} label={guard.paused ? guard.reasons.join('; ') : `Daily risk OK (${guard.todayR >= 0 ? '+' : ''}${guard.todayR.toFixed(1)}R today)`} />
                <Check ok={!expo.blocked} label={expo.blocked ? expo.reasons.join('; ') : `Exposure OK (${expo.count} open · ${expo.openRiskR.toFixed(1)}R at risk)`} />
                <Check ok={liq.safe || lev < +p.default_leverage} label={`Liquidation ≈ ${fmtPrice(liq.liq)} at ${p.default_leverage}x — max safe ${liq.maxSafe}x`} />
                <Check ok={!blk} label={blk || 'No news blackout'} />
                <Check ok={!fundWarn} warn label={fundWarn || (funding ? 'Funding neutral' : 'Funding n/a')} />
                {strategy.engine !== 'classic' && <Check ok={htfNow === (fresh.side === 'long' ? 'up' : 'down')} label={`${htfKey ? tfLabel(htfKey) : 'Higher'} trend ${htfNow || 'n/a'}`} />}
              </div>

              {openOpp.length > 0 && <div className="exit-banner">⚠ You have an open {openOpp[0].side.toUpperCase()} on {baseAsset(symbol)} — this is an <b>exit</b> signal. Consider closing near {fmtPrice(fresh.close)}.</div>}
              <div className="plan">
                <div><b>{fresh.side === 'long' ? 'Long' : 'Short'}</b> — when price {fresh.side === 'long' ? 'drops' : 'rises'} to {fmtPrice(fresh.trigger_price)}, place {fresh.side === 'long' ? 'buy' : 'sell'} limit at {fmtPrice(fresh.limit_price)}</div>
                {fresh.tp1 ? <>
                  <div><b>Stop loss</b> {fmtPrice(fresh.stop_loss)} — beyond the recent swing {fresh.side === 'long' ? 'low' : 'high'}</div>
                  <div><b>TP1</b> {fmtPrice(fresh.tp1)} — close {strategy.tp1_pct}%, move stop to {fmtPrice(fresh.limit_price)} (breakeven)</div>
                  <div><b>Runner</b> — trail the rest; the app alerts you when to move the stop and when it's hit</div>
                </> : fresh.take_profit ? <>
                  <div><b>Take profit</b> — {fresh.side === 'long' ? 'sell' : 'buy back'} all at {fmtPrice(fresh.take_profit)}</div>
                  <div><b>Cut loss</b> — {fresh.side === 'long' ? 'sell' : 'buy back'} at {fmtPrice(fresh.stop_loss)}</div>
                </> : <>
                  <div><b>Stop loss</b> {fmtPrice(fresh.stop_loss)} — {fresh.setup_type === 'breakout' ? `${2} ATR beyond the entry` : 'below the recent swing low'}</div>
                  <div><b>Exit</b> — move your stop up as the app alerts you (trailing {fresh.trail_mult}× ATR). Expect ~35% winners; the winners are much bigger than the losers.</div>
                </>}
              </div>
              <HoldBox hold={hold} source={bt?.metrics?.hold?.samples >= 5 ? 'backtest' : 'recent'} />
              <ul className="reasons">{fresh.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
              {hardBlocks.length > 0 && !override ? (
                <div className="row gap">
                  <button className="btn primary" disabled>Blocked by risk rules</button>
                  <button className="btn ghost sm" onClick={() => setOverride(true)}>Override…</button>
                </div>
              ) : (
                <div className="row gap">
                  <button className="btn primary" disabled={status === 'taken'} onClick={addToBoard}>{status === 'taken' ? 'On board ✓' : override ? 'Add anyway (logged)' : `Add to board (${p.paper_mode ?? true ? 'paper' : 'live'})`}</button>
                  <button className="btn ghost" disabled={!saved || status === 'dismissed'} onClick={() => data.updateSignal(saved.id, { status: 'dismissed' })}>Dismiss</button>
                </div>
              )}
              <p className="muted small">Place this as a limit order on your exchange. Signal valid ~4 candles.</p>
            </>
          ) : (
            <>
              <div className="signal-action"><span className="badge neutral">WAIT</span><span className="conf muted">No setup scoring {strategy.min_score}+</span></div>
              {blockedNow ? (
                <div className="blocked-box">
                  <b>{blockedNow.side === 'long' ? 'Long' : 'Short'} setup (score {blockedNow.confidence}) filtered out:</b>
                  <ul>{blockedNow.blocked.map((b) => <li key={b}>{b}</li>)}</ul>
                  <div className="muted small">Filters skip low-quality trades. Change them in Settings → Strategy.</div>
                </div>
              ) : now && (
                <p className="muted small">Strongest bias now: <b className={now.side === 'long' ? 'up' : 'down'}>{now.side.toUpperCase()}</b> at score {now.confidence}. A trigger fires when a closed candle scores ≥ {strategy.min_score} and passes the filters.</p>
              )}
              <HoldBox hold={hold} source={bt?.metrics?.hold?.samples >= 5 ? 'backtest' : 'recent'} />
              {latest && <p className="muted small">Last trigger: {latest.side === 'long' ? 'BUY' : 'SELL'} @ {fmtPrice(latest.limit_price)} ({closed.length - 1 - latest.index} candles ago)</p>}
            </>
          )}
        </div>

        <MarketsList data={data} tickers={tickers} symbol={symbol} setSymbol={setSymbol} tf={tf} strategy={strategy} minGrade={minGrade} />

        <div className="action-bar">
          <button className="btn big long" onClick={() => onNewSetup({ symbol, side: 'long', timeframe: tf, limit_price: price })}>Long</button>
          <button className="btn big short" onClick={() => onNewSetup({ symbol, side: 'short', timeframe: tf, limit_price: price })}>Short</button>
        </div>
      </aside>
    </div>
  );
}

function Check({ ok, label, warn }) {
  return <div className={`check-row ${ok ? '' : warn ? 'warn' : 'bad'}`}><span>{ok ? '✓' : warn ? '!' : '✗'}</span> {label}</div>;
}

function HoldBox({ hold, source }) {
  return (
    <div className="hold">
      <div className="row between"><b>⏱ Holding period</b><span className="tag">{hold.source === 'history' ? `from ${hold.stats.samples} ${source === 'backtest' ? 'backtest' : 'recent'} trades` : 'rule of thumb'}</span></div>
      <div>Expect an exit within <b>{fmtDuration(hold.minMs)} – {fmtDuration(hold.maxMs)}</b> <span className="muted">({hold.minBars}–{hold.maxBars} candles)</span></div>
      <div>Time stop: <b>exit after {fmtDuration(hold.stopMs)}</b> if still open</div>
      {hold.stats && <div className="muted small">Median {hold.stats.median} candles · win rate {hold.stats.winRate}%</div>}
    </div>
  );
}

const FVG_AGES = [[50, '50'], [100, '100'], [200, '200'], [0, 'All']];
function FvgRow({ zones, price, age, setAge }) {
  if (!price) return null;
  const { bull, bear } = nearestFvg(zones, price);
  const open = zones.filter((z) => z.status !== 'filled');
  const d = (x) => `${(((x - price) / price) * 100).toFixed(2)}%`;
  return (
    <div className="fvg-row">
      <span className="muted small">FVG · {open.filter((z) => z.type === 'bull').length} bullish / {open.filter((z) => z.type === 'bear').length} bearish unfilled</span>
      <span className="age-pick" title="Hide gaps older than this many candles">
        <span className="muted small">last</span>
        {FVG_AGES.map(([v, l]) => <button key={v} className={`age-btn ${age === v ? 'on' : ''}`} onClick={() => setAge(v)}>{l}</button>)}
        <span className="muted small">candles</span>
      </span>
      {bull ? <span className="fvg-chip bull" title="Nearest unfilled bullish gap below price">▲ {fmtPrice(bull.bottom)}–{fmtPrice(bull.top)} <span className="muted">mid {fmtPrice(bull.mid)} · {d(bull.top)}{bull.status === 'partial' ? ' · partly filled' : ''}</span></span>
        : <span className="fvg-chip muted">No bullish gap below</span>}
      {bear ? <span className="fvg-chip bear" title="Nearest unfilled bearish gap above price">▼ {fmtPrice(bear.bottom)}–{fmtPrice(bear.top)} <span className="muted">mid {fmtPrice(bear.mid)} · +{d(bear.bottom).replace('-', '')}{bear.status === 'partial' ? ' · partly filled' : ''}</span></span>
        : <span className="fvg-chip muted">No bearish gap above</span>}
    </div>
  );
}

function ObRow({ zones, price, age, setAge }) {
  if (!price) return null;
  const { bull, bear } = nearestOb(zones, price);
  const act = zones.filter((z) => z.status !== 'broken');
  const d = (x) => `${(((x - price) / price) * 100).toFixed(2)}%`;
  return (
    <div className="fvg-row">
      <span className="muted small">Order blocks · {act.filter((z) => z.type === 'bull').length} bullish / {act.filter((z) => z.type === 'bear').length} bearish active</span>
      <span className="age-pick" title="Hide order blocks older than this many candles">
        <span className="muted small">last</span>
        {FVG_AGES.map(([v, l]) => <button key={v} className={`age-btn ${age === v ? 'on' : ''}`} onClick={() => setAge(v)}>{l}</button>)}
        <span className="muted small">candles</span>
      </span>
      {bull ? <span className="fvg-chip ob-bull" title="Nearest active bullish order block below price">▲ OB {fmtPrice(bull.bottom)}–{fmtPrice(bull.top)} <span className="muted">mid {fmtPrice(bull.mid)} · {d(bull.top)}{bull.status === 'tested' ? ' · tested' : ''}</span></span>
        : <span className="fvg-chip muted">No bullish OB below</span>}
      {bear ? <span className="fvg-chip ob-bear" title="Nearest active bearish order block above price">▼ OB {fmtPrice(bear.bottom)}–{fmtPrice(bear.top)} <span className="muted">mid {fmtPrice(bear.mid)} · +{d(bear.bottom).replace('-', '')}{bear.status === 'tested' ? ' · tested' : ''}</span></span>
        : <span className="fvg-chip muted">No bearish OB above</span>}
    </div>
  );
}

function FibBar({ data, symbol, tf, fib, setFib }) {
  const list = data.drawings.filter((d) => d.symbol === symbol && d.kind === 'fib');
  return (
    <div className="fib-bar">
      <button className={`chip ${fib.draw ? 'on drawing' : ''}`} onClick={() => setFib((f) => ({ ...f, draw: !f.draw }))} title="Draw a Fibonacci retracement">
        📐 {fib.draw ? 'Drawing… (Esc to cancel)' : 'Fib'}
      </button>
      {fib.draw && <span className="muted small">Click the swing start, then the swing end.</span>}
      <button className={`chip ${fib.magnet ? 'on' : ''}`} onClick={() => setFib((f) => ({ ...f, magnet: !f.magnet }))} title="Snap to the candle's open/high/low/close">🧲 Magnet</button>
      <button className={`chip ${fib.ext ? 'on' : ''}`} onClick={() => setFib((f) => ({ ...f, ext: !f.ext }))} title="Show 1.272 / 1.618 extension targets">Extensions</button>
      {list.map((d, i) => (
        <span key={d.id} className={`fib-item ${fib.selected === d.id ? 'sel' : ''}`} onClick={() => setFib((f) => ({ ...f, selected: f.selected === d.id ? null : d.id }))} title={`Drawn on ${d.timeframe || '?'}`}>
          Fib {i + 1} · {fmtPrice(+d.a_price)} → {fmtPrice(+d.b_price)}
          <button className="x sm" onClick={(e) => { e.stopPropagation(); data.deleteDrawing(d.id); }} title="Delete">×</button>
        </span>
      ))}
      {list.length > 1 && <button className="link small" onClick={() => data.clearDrawings(symbol)}>Clear all</button>}
    </div>
  );
}
