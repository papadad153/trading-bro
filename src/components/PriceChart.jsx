import { useEffect, useRef, useState } from 'react';
import { createChart, CrosshairMode, LineStyle } from 'lightweight-charts';
import { vwap } from '../lib/indicators.js';
import { chartTime, chartTick } from '../lib/format.js';
import { FvgPrimitive } from '../lib/fvgPrimitive.js';
import { FibPrimitive, makeTimeToLogical } from '../lib/fibPrimitive.js';
import { fmtPrice } from '../lib/format.js';

const C = { bg: 'transparent', text: '#9a9aa6', grid: 'rgba(255,255,255,0.04)', up: '#2ec27e', down: '#ff3b5c', purple: '#ab9ff2', amber: '#f5b041', blue: '#5dade2', muted: 'rgba(171,159,242,0.35)' };

const baseOpts = (height) => ({
  height,
  layout: { background: { color: C.bg }, textColor: C.text, fontFamily: 'Inter, system-ui, sans-serif' },
  grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
  crosshair: { mode: CrosshairMode.Normal },
  rightPriceScale: { borderVisible: false },
  timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, tickMarkFormatter: chartTick },
  localization: { timeFormatter: chartTime }, // Singapore time
  autoSize: true,
});

const line = (vals, candles) => vals.map((v, i) => (v == null ? { time: candles[i].time } : { time: candles[i].time, value: v }));

function useSubChart(containerRef, enabled, mainChartRef, build) {
  const ref = useRef(null);
  useEffect(() => {
    if (!enabled || !containerRef.current) return;
    const chart = createChart(containerRef.current, { ...baseOpts(110), timeScale: { visible: false }, rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.08, bottom: 0.08 } } });
    ref.current = { chart, ...build(chart) };
    const main = mainChartRef.current;
    const sync = (r) => r && chart.timeScale().setVisibleLogicalRange(r);
    main?.timeScale().subscribeVisibleLogicalRangeChange(sync);
    const r = main?.timeScale().getVisibleLogicalRange(); if (r) chart.timeScale().setVisibleLogicalRange(r);
    return () => { main?.timeScale().unsubscribeVisibleLogicalRangeChange(sync); chart.remove(); ref.current = null; };
  }, [enabled]); // eslint-disable-line
  return ref;
}

export default function PriceChart({ candles, ind, toggles, history, active, periods = { fast: 9, slow: 21, trend: 200 }, fvgZones = [], obZones = [], fibs = [], fibDraw = false, fibMagnet = true, fibExt = false, fibSelected = null, onFibCreate, onFibCancel }) {
  const mainEl = useRef(null), rsiEl = useRef(null), macdEl = useRef(null);
  const chartRef = useRef(null), s = useRef({}), lines = useRef([]);
  const fitted = useRef(false);

  useEffect(() => {
    const chart = createChart(mainEl.current, baseOpts(380));
    chartRef.current = chart;
    s.current.candles = chart.addCandlestickSeries({ upColor: C.up, downColor: C.down, borderVisible: false, wickUpColor: C.up, wickDownColor: C.down });
    s.current.volume = chart.addHistogramSeries({ priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
    chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    const mk = (color, w = 1.5, style = LineStyle.Solid) => chart.addLineSeries({ color, lineWidth: w, lineStyle: style, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    s.current.emaFast = mk(C.amber); s.current.emaSlow = mk(C.blue); s.current.emaTrend = mk('#e8e8ee', 1, LineStyle.Dashed);
    s.current.bbU = mk(C.muted, 1); s.current.bbM = mk(C.muted, 1, LineStyle.Dotted); s.current.bbL = mk(C.muted, 1);
    s.current.vwap = mk('#d980fa', 1.5, LineStyle.Dashed);
    s.current.fvg = new FvgPrimitive();
    s.current.candles.attachPrimitive(s.current.fvg);
    s.current.ob = new FvgPrimitive();
    s.current.candles.attachPrimitive(s.current.ob);
    s.current.fib = new FibPrimitive(fmtPrice);
    s.current.candles.attachPrimitive(s.current.fib);
    return () => { chart.remove(); chartRef.current = null; fitted.current = false; };
  }, []);

  const rsiRef = useSubChart(rsiEl, toggles.rsi, chartRef, (ch) => {
    const r = ch.addLineSeries({ color: C.purple, lineWidth: 1.5, priceLineVisible: false, autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }) });
    r.createPriceLine({ price: 70, color: 'rgba(255,59,92,0.5)', lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false });
    r.createPriceLine({ price: 30, color: 'rgba(46,194,126,0.5)', lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false });
    return { r };
  });
  const macdRef = useSubChart(macdEl, toggles.macd, chartRef, (ch) => ({
    h: ch.addHistogramSeries({ priceLineVisible: false, lastValueVisible: false }),
    l: ch.addLineSeries({ color: C.blue, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: false }),
    g: ch.addLineSeries({ color: C.amber, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: false }),
  }));

  // data
  useEffect(() => {
    if (!chartRef.current || !candles.length || !ind) return;
    const x = s.current;
    x.candles.setData(candles);
    x.volume.setData(candles.map((c) => ({ time: c.time, value: c.volume, color: c.close >= c.open ? 'rgba(46,194,126,0.35)' : 'rgba(255,59,92,0.35)' })));
    x.emaFast.setData(line(ind.emaFast, candles)); x.emaSlow.setData(line(ind.emaSlow, candles)); x.emaTrend.setData(line(ind.emaTrend, candles));
    x.bbU.setData(line(ind.bb.upper, candles)); x.bbM.setData(line(ind.bb.mid, candles)); x.bbL.setData(line(ind.bb.lower, candles));
    if (toggles.vwap) x.vwap.setData(line(vwap(candles), candles));
    if (rsiRef.current) rsiRef.current.r.setData(line(ind.rsi, candles));
    if (macdRef.current) {
      macdRef.current.h.setData(ind.macd.hist.map((v, i) => (v == null ? { time: candles[i].time } : { time: candles[i].time, value: v, color: v >= 0 ? 'rgba(46,194,126,0.6)' : 'rgba(255,59,92,0.6)' })));
      macdRef.current.l.setData(line(ind.macd.line, candles)); macdRef.current.g.setData(line(ind.macd.signal, candles));
    }
    if (!fitted.current) { chartRef.current.timeScale().setVisibleLogicalRange({ from: candles.length - 120, to: candles.length + 5 }); fitted.current = true; }
  }, [candles, ind, toggles.vwap, toggles.rsi, toggles.macd]); // eslint-disable-line

  useEffect(() => { fitted.current = false; }, [candles[0]?.time]); // new symbol/timeframe

  // toggles
  useEffect(() => {
    const x = s.current; if (!x.candles) return;
    x.volume.applyOptions({ visible: !!toggles.volume });
    [x.emaFast, x.emaSlow].forEach((l) => l.applyOptions({ visible: !!toggles.ema }));
    x.emaTrend.applyOptions({ visible: !!toggles.ema200 });
    [x.bbU, x.bbM, x.bbL].forEach((l) => l.applyOptions({ visible: !!toggles.bb }));
    x.vwap.applyOptions({ visible: !!toggles.vwap });
  }, [toggles]);

  // Fair Value Gap zones
  useEffect(() => { s.current.fvg?.setZones(toggles.fvg ? fvgZones : []); }, [fvgZones, toggles.fvg]);
  // Order block zones (second primitive so they draw independently)
  useEffect(() => { s.current.ob?.setZones(toggles.ob ? obZones : []); }, [obZones, toggles.ob]);

  // ---- Legend: hovered candle index (null = latest) ----
  const [hoverIdx, setHoverIdx] = useState(null);
  useEffect(() => {
    const chart = chartRef.current; if (!chart) return;
    const h = (param) => setHoverIdx(param?.logical != null && param.point ? Math.round(param.logical) : null);
    chart.subscribeCrosshairMove(h);
    return () => chart.unsubscribeCrosshairMove(h);
  }, []);

  // ---- Fibonacci drawing tool ----
  const candlesRef = useRef(candles); candlesRef.current = candles;
  const drawRef = useRef({ on: false, a: null }); drawRef.current.on = fibDraw;
  const cbRef = useRef({}); cbRef.current = { onFibCreate, onFibCancel, magnet: fibMagnet };
  useEffect(() => { if (!fibDraw) { drawRef.current.a = null; s.current.fib?.set({ preview: null }); } }, [fibDraw]);
  useEffect(() => { s.current.fib?.set({ fibs, ext: fibExt, selected: fibSelected, timeToLogical: makeTimeToLogical(candles) }); }, [fibs, fibExt, fibSelected, candles]);
  useEffect(() => {
    const chart = chartRef.current; if (!chart) return;
    // click/hover point → {time, price}; magnet snaps to the nearest open/high/low/close of that candle
    const pointAt = (param) => {
      if (!param?.point || param.logical == null) return null;
      const cs = candlesRef.current; if (!cs.length) return null;
      let price = s.current.candles.coordinateToPrice(param.point.y); if (price == null) return null;
      const n = cs.length, idx = Math.round(param.logical), step = n > 1 ? cs[n - 1].time - cs[n - 2].time : 60;
      const time = idx >= 0 && idx < n ? cs[idx].time : idx >= n ? cs[n - 1].time + (idx - n + 1) * step : cs[0].time + idx * step;
      if (cbRef.current.magnet && idx >= 0 && idx < n) {
        const c = cs[idx]; price = [c.open, c.high, c.low, c.close].reduce((best, v) => (Math.abs(v - price) < Math.abs(best - price) ? v : best), c.high);
      }
      return { time, price };
    };
    const onClick = (param) => {
      const d = drawRef.current; if (!d.on) return;
      const pt = pointAt(param); if (!pt) return;
      if (!d.a) { d.a = pt; s.current.fib.set({ preview: { a_time: pt.time, a_price: pt.price, b_time: pt.time, b_price: pt.price } }); }
      else {
        const a = d.a; d.a = null; s.current.fib.set({ preview: null });
        if (a.price !== pt.price) cbRef.current.onFibCreate?.({ a_time: a.time, a_price: a.price, b_time: pt.time, b_price: pt.price });
      }
    };
    const onMove = (param) => {
      const d = drawRef.current; if (!d.on || !d.a) return;
      const pt = pointAt(param); if (!pt) return;
      s.current.fib.set({ preview: { a_time: d.a.time, a_price: d.a.price, b_time: pt.time, b_price: pt.price } });
    };
    const onKey = (e) => { if (e.key === 'Escape' && drawRef.current.on) { drawRef.current.a = null; s.current.fib?.set({ preview: null }); cbRef.current.onFibCancel?.(); } };
    chart.subscribeClick(onClick); chart.subscribeCrosshairMove(onMove); window.addEventListener('keydown', onKey);
    return () => { chart.unsubscribeClick(onClick); chart.unsubscribeCrosshairMove(onMove); window.removeEventListener('keydown', onKey); };
  }, []); // eslint-disable-line

  // signal markers
  useEffect(() => {
    const x = s.current; if (!x.candles) return;
    x.candles.setMarkers(!toggles.signals ? [] : history.map((h) => ({
      time: h.candle_time, position: h.side === 'long' ? 'belowBar' : 'aboveBar',
      color: h.side === 'long' ? C.up : C.down, shape: h.side === 'long' ? 'arrowUp' : 'arrowDown',
      text: h.side === 'long' ? 'BUY' : 'SELL',
    })));
  }, [history, toggles.signals]);

  // active signal levels
  useEffect(() => {
    const x = s.current; if (!x.candles) return;
    lines.current.forEach((l) => x.candles.removePriceLine(l)); lines.current = [];
    if (!active) return;
    const add = (price, color, title, style = LineStyle.Dashed) => lines.current.push(x.candles.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: true, title }));
    add(active.limit_price, C.purple, active.side === 'long' ? 'BUY LIMIT' : 'SELL LIMIT', LineStyle.Solid);
    add(active.stop_loss, C.down, 'SL');
    if (active.tp1) { add(active.tp1, C.up, 'TP1'); if (active.take_profit) add(active.take_profit, 'rgba(46,194,126,0.5)', 'TARGET', LineStyle.Dotted); }
    else if (active.take_profit) add(active.take_profit, C.up, 'TP');
  }, [active]);

  return (
    <div className="chart-wrap">
      <Legend ind={ind} candles={candles} idx={hoverIdx} toggles={toggles} periods={periods} />
      <div ref={mainEl} className={`chart-main ${fibDraw ? 'drawing' : ''}`} />
      {toggles.rsi && <div className="sub-label">RSI</div>}
      {toggles.rsi && <div ref={rsiEl} className="chart-sub" />}
      {toggles.macd && <div className="sub-label">MACD</div>}
      {toggles.macd && <div ref={macdEl} className="chart-sub" />}
    </div>
  );
}

function Legend({ ind, candles, idx, toggles, periods }) {
  if (!ind || !candles.length) return null;
  const n = candles.length;
  const i = idx == null || idx < 0 || idx >= n ? n - 1 : idx;
  const v = (arr) => (arr?.[i] == null ? '—' : fmtPrice(arr[i]));
  const vw = toggles.vwap ? vwap(candles) : null;
  const items = [
    toggles.ema && { color: C.amber, label: `EMA ${periods.fast}`, hint: 'fast', value: v(ind.emaFast) },
    toggles.ema && { color: C.blue, label: `EMA ${periods.slow}`, hint: 'slow', value: v(ind.emaSlow) },
    toggles.ema200 && { color: '#e8e8ee', dashed: true, label: `EMA ${periods.trend}`, hint: 'trend', value: v(ind.emaTrend) },
    toggles.bb && { color: '#ab9ff2', label: 'Bollinger 20,2', value: ind.bb.upper[i] == null ? '—' : `${fmtPrice(ind.bb.lower[i])} – ${fmtPrice(ind.bb.upper[i])}` },
    toggles.vwap && { color: '#d980fa', dashed: true, label: 'VWAP', value: v(vw) },
  ].filter(Boolean);
  if (!items.length) return null;
  return (
    <div className="chart-legend">
      {items.map((it) => (
        <div key={it.label} className="lg-item">
          <span className={`lg-swatch ${it.dashed ? 'dashed' : ''}`} style={{ '--c': it.color }} />
          <span className="lg-label">{it.label}</span>{it.hint && <span className="lg-hint">{it.hint}</span>}
          <span className="lg-val" style={{ color: it.color }}>{it.value}</span>
        </div>
      ))}
    </div>
  );
}
