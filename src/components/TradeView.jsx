import { useEffect, useMemo, useRef, useState } from 'react';
import PriceChart from './PriceChart.jsx';
import MarketsList from './MarketsList.jsx';
import { useCandles } from '../hooks/useMarket.js';
import { TIMEFRAMES, SOURCES, tfMs } from '../lib/market.js';
import { computeIndicators, scanSignals, evaluateBar, positionSize, holdStats, holdingPlan, fmtDuration, MIN_CONFIDENCE } from '../lib/signals.js';
import { fmtPrice, fmtPct, fmtUsd, baseAsset, fmtSgt } from '../lib/format.js';
import { notify } from '../lib/notify.js';

const INDICATORS = [
  ['ema', 'EMA 9/21'], ['ema200', 'EMA 200'], ['bb', 'Bollinger'], ['vwap', 'VWAP'],
  ['volume', 'Volume'], ['rsi', 'RSI'], ['macd', 'MACD'], ['signals', 'Signals'],
];

export default function TradeView({ data, tickers, source, symbol, setSymbol, tf, setTf, onNewSetup }) {
  const { candles, closedTick, loading, error, live, provider } = useCandles(symbol, tf, source);
  const [toggles, setToggles] = useState({ ema: true, ema200: true, bb: false, vwap: false, volume: true, rsi: true, macd: false, signals: true });
  const strategy = data.strategy;

  const ind = useMemo(() => (candles.length ? computeIndicators(candles, strategy) : null), [candles, strategy]);
  const closed = useMemo(() => candles.slice(0, -1), [candles.length, candles[0]?.time, closedTick]); // eslint-disable-line
  const scan = useMemo(() => (closed.length > 50 ? scanSignals(closed, strategy) : { signals: [], ind: null }), [closed, strategy]);

  const stats = useMemo(() => holdStats(closed, scan.signals), [closed, scan]);
  const hold = useMemo(() => holdingPlan(tfMs(tf), stats), [stats, tf]);
  const latest = scan.signals[scan.signals.length - 1];
  const fresh = latest && latest.index >= closed.length - 3 ? latest : null;
  const scores = useMemo(() => {
    if (!scan.ind || closed.length < 3) return null;
    const i = closed.length - 1;
    const sig = evaluateBar(closed, scan.ind, i, strategy, 0);
    return sig;
  }, [scan, closed, strategy]);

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
      take_profit: fresh.take_profit, confidence: fresh.confidence, reasons: fresh.reasons, hold_minutes: Math.round(hold.stopMs / 60000),
      candle_time: new Date(fresh.candle_time * 1000).toISOString(),
      expires_at: new Date((fresh.candle_time * 1000) + tfMs(tf) * 4).toISOString(),
    };
    const existing = data.signals.find((s) => s.symbol === symbol && s.timeframe === tf && s.side === fresh.side && new Date(s.candle_time).getTime() === fresh.candle_time * 1000);
    if (existing) { setSaved(existing); return; }
    data.saveSignal(row).then((r) => {
      setSaved(r);
      if (fresh.index === closed.length - 1) {
        const opp = data.setups.filter((x) => x.symbol === symbol && x.stage === 'in_position' && x.side !== fresh.side);
        opp.forEach((x) => notify(`EXIT NOW · ${baseAsset(symbol)} ${x.side.toUpperCase()}`,
          `Trend flipped ${fresh.side === 'long' ? 'up' : 'down'} on ${tf}. Close your ${x.side} near ${fmtPrice(fresh.close)} instead of waiting for SL.`, 'loss'));
        notify(`${fresh.side === 'long' ? 'BUY' : 'SELL'} ${baseAsset(symbol)} · ${tf}`, `${fresh.side === 'long' ? 'Long: buy' : 'Short: sell'} limit @ ${fmtPrice(fresh.limit_price)} · SL ${fmtPrice(fresh.stop_loss)} · TP ${fmtPrice(fresh.take_profit)}`);
      }
    }).catch(() => {});
  }, [fresh?.candle_time, fresh?.side, symbol, tf]); // eslint-disable-line

  const last = candles[candles.length - 1];
  const tk = tickers[symbol];
  const price = last?.close ?? tk?.price;
  const p = data.profile || { account_size: 1000, risk_per_trade_pct: 1, default_leverage: 5 };
  const size = fresh ? positionSize({ accountSize: +p.account_size, riskPct: +p.risk_per_trade_pct, entry: fresh.limit_price, stop: fresh.stop_loss, leverage: p.default_leverage }) : null;
  const status = saved?.status;
  const openOpp = fresh ? data.setups.filter((x) => x.symbol === symbol && x.stage === 'in_position' && x.side !== fresh.side) : [];

  const addToBoard = async () => {
    const setup = await data.createSetup({
      signal_id: saved?.id ?? null, symbol, timeframe: tf, side: fresh.side, stage: 'limit_set',
      trigger_price: fresh.trigger_price, limit_price: fresh.limit_price, stop_loss: fresh.stop_loss, take_profit: fresh.take_profit,
      quantity: size ? +size.qty.toPrecision(6) : null, leverage: p.default_leverage,
      hold_minutes: Math.round(hold.stopMs / 60000),
      due_at: new Date(Date.now() + tfMs(tf) * 6).toISOString(),
      notes: `Hold ${fmtDuration(hold.minMs)}–${fmtDuration(hold.maxMs)}; time stop ${fmtDuration(hold.stopMs)} after fill. ` + fresh.reasons.join(' · '),
    });
    if (saved) await data.updateSignal(saved.id, { status: 'taken' });
    return setup;
  };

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
          {error && <div className="error">Market data unavailable: {error}</div>}
          <PriceChart candles={candles} ind={ind} toggles={toggles} history={scan.signals} active={fresh} />
        </div>
      </section>

      <aside className="col-side">
        <div className={`card signal-card ${fresh ? fresh.side : 'neutral'}`}>
          <div className="card-title">Signal · {baseAsset(symbol)} {TIMEFRAMES.find((t) => t.key === tf)?.label}</div>
          {fresh ? (
            <>
              <div className="signal-action">
                <span className={`badge ${fresh.side}`}>{fresh.side === 'long' ? 'BUY LIMIT' : 'SELL LIMIT'}</span>
                <span className="conf">{fresh.confidence}% confidence</span>
                <span className="muted small">{fmtSgt((fresh.candle_time + tfMs(tf) / 1000) * 1000, { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short', hour12: false })} SGT</span>
              </div>
              <div className="levels">
                <div><label>Trigger price</label><b>{fmtPrice(fresh.trigger_price)}</b></div>
                <div><label>Limit price ({fresh.side === 'long' ? 'buy' : 'sell'})</label><b>{fmtPrice(fresh.limit_price)}</b></div>
                <div><label>Stop loss</label><b className="down">{fmtPrice(fresh.stop_loss)}</b></div>
                <div><label>Take profit</label><b className="up">{fmtPrice(fresh.take_profit)}</b></div>
                <div className="span2"><label>Risk : Reward</label><b>1 : {(Math.abs(fresh.take_profit - fresh.limit_price) / Math.abs(fresh.limit_price - fresh.stop_loss)).toFixed(1)}</b> <span className="muted small">risk {(Math.abs(fresh.limit_price - fresh.stop_loss) / fresh.limit_price * 100).toFixed(2)}% · reward {(Math.abs(fresh.take_profit - fresh.limit_price) / fresh.limit_price * 100).toFixed(2)}%</span></div>
                <div><label>Size ({p.risk_per_trade_pct}% risk)</label><b>{size ? `${fmtPrice(size.qty)} ${baseAsset(symbol)}` : '—'}</b></div>
                <div><label>Margin @ {p.default_leverage}x</label><b>{size ? fmtUsd(size.margin) : '—'}</b></div>
              </div>
              {openOpp.length > 0 && <div className="exit-banner">⚠ You have an open {openOpp[0].side.toUpperCase()} on {baseAsset(symbol)} — this is an <b>exit</b> signal. Consider closing near {fmtPrice(fresh.close)}.</div>}
              <div className="plan">
                <div><b>{fresh.side === 'long' ? 'Long' : 'Short'}</b> — when price {fresh.side === 'long' ? 'drops' : 'rises'} to {fmtPrice(fresh.trigger_price)}, place {fresh.side === 'long' ? 'buy' : 'sell'} limit at {fmtPrice(fresh.limit_price)}</div>
                <div><b>Take profit</b> — {fresh.side === 'long' ? 'sell' : 'buy back'} at {fmtPrice(fresh.take_profit)}</div>
                <div><b>Cut loss</b> — {fresh.side === 'long' ? 'sell' : 'buy back'} at {fmtPrice(fresh.stop_loss)}</div>
              </div>
              <HoldBox hold={hold} />
              <ul className="reasons">{fresh.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
              <div className="row gap">
                <button className="btn primary" disabled={status === 'taken'} onClick={addToBoard}>{status === 'taken' ? 'On board ✓' : 'Add to board'}</button>
                <button className="btn ghost" disabled={!saved || status === 'dismissed'} onClick={() => data.updateSignal(saved.id, { status: 'dismissed' })}>Dismiss</button>
              </div>
              <p className="muted small">Place this as a limit order on your exchange. Signal valid ~4 candles.</p>
            </>
          ) : (
            <>
              <div className="signal-action"><span className="badge neutral">WAIT</span><span className="conf muted">No setup ≥ {MIN_CONFIDENCE}%</span></div>
              {scores && (
                <p className="muted small">Strongest bias now: <b className={scores.side === 'long' ? 'up' : 'down'}>{scores.side.toUpperCase()}</b> at {scores.confidence}%. A trigger fires when a closed candle scores ≥ {MIN_CONFIDENCE}%.</p>
              )}
              <HoldBox hold={hold} />
              {latest && <p className="muted small">Last trigger: {latest.side === 'long' ? 'BUY' : 'SELL'} @ {fmtPrice(latest.limit_price)} ({closed.length - 1 - latest.index} candles ago)</p>}
            </>
          )}
        </div>

        <MarketsList data={data} tickers={tickers} symbol={symbol} setSymbol={setSymbol} />

        <div className="action-bar">
          <button className="btn big long" onClick={() => onNewSetup({ symbol, side: 'long', timeframe: tf, limit_price: price })}>Long</button>
          <button className="btn big short" onClick={() => onNewSetup({ symbol, side: 'short', timeframe: tf, limit_price: price })}>Short</button>
        </div>
      </aside>
    </div>
  );
}

function HoldBox({ hold }) {
  return (
    <div className="hold">
      <div className="row between"><b>⏱ Holding period</b><span className="tag">{hold.source === 'history' ? `from ${hold.stats.samples} past trades` : 'rule of thumb'}</span></div>
      <div>Expect TP/SL within <b>{fmtDuration(hold.minMs)} – {fmtDuration(hold.maxMs)}</b> <span className="muted">({hold.minBars}–{hold.maxBars} candles)</span></div>
      <div>Time stop: <b>exit after {fmtDuration(hold.stopMs)}</b> if neither is hit</div>
      {hold.stats && <div className="muted small">Median {hold.stats.median} candles · win rate {hold.stats.winRate}% on this chart</div>}
    </div>
  );
}
