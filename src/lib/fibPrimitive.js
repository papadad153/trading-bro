// Fibonacci retracement drawings for lightweight-charts (series primitive).
// A fib is drawn from point A (swing start) to point B (swing end), like TradingView:
//   level r price = B + (A − B) × r   → 0 at B, 1 at A; 0.5–0.618 shaded ("golden pocket").
//   Extensions (targets beyond B in the swing direction): A + (B − A) × 1.272 / 1.618.
// Anchors are stored as unix time + price, so a fib drawn on one timeframe also shows on the others.

export const FIB_LEVELS = [
  { r: 0, color: '#9a9aa6' }, { r: 0.236, color: '#ff5c7a' }, { r: 0.382, color: '#f5b041' },
  { r: 0.5, color: '#2ec27e' }, { r: 0.618, color: '#1abc9c' }, { r: 0.786, color: '#5dade2' }, { r: 1, color: '#9a9aa6' },
];
export const FIB_EXT = [{ e: 1.272, color: '#ab9ff2' }, { e: 1.618, color: '#ab9ff2' }];

export function fibPrices(a, b, ext = false) {
  const out = FIB_LEVELS.map((l) => ({ ...l, label: l.r.toString(), price: b + (a - b) * l.r }));
  if (ext) FIB_EXT.forEach((x) => out.push({ r: null, color: x.color, label: `${x.e} ext`, price: a + (b - a) * x.e }));
  return out;
}

class FibRenderer {
  constructor(items, fmt) { this._items = items; this._fmt = fmt; }
  draw(target) {
    target.useBitmapCoordinateSpace(({ context: ctx, bitmapSize, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
      for (const it of this._items) {
        const x1 = Math.max(0, Math.round(it.x1 * hr)), x2 = bitmapSize.width;
        if (x1 >= x2) continue;
        // golden pocket band
        const g5 = it.levels.find((l) => l.r === 0.5), g6 = it.levels.find((l) => l.r === 0.618);
        if (g5?.y != null && g6?.y != null) {
          ctx.fillStyle = it.preview ? 'rgba(26,188,156,0.06)' : 'rgba(26,188,156,0.10)';
          const ya = Math.round(Math.min(g5.y, g6.y) * vr), yb = Math.round(Math.max(g5.y, g6.y) * vr);
          ctx.fillRect(x1, ya, x2 - x1, Math.max(1, yb - ya));
        }
        ctx.font = `${Math.round(10.5 * vr)}px Inter, system-ui, sans-serif`;
        for (const l of it.levels) {
          if (l.y == null) continue;
          const y = Math.round(l.y * vr) + 0.5;
          ctx.strokeStyle = l.color; ctx.globalAlpha = it.preview ? 0.55 : (it.selected ? 1 : 0.85);
          ctx.lineWidth = Math.max(1, Math.round((it.selected ? 2 : 1) * hr));
          if (l.r == null) ctx.setLineDash([5 * hr, 4 * hr]);
          ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2, y); ctx.stroke(); ctx.setLineDash([]);
          ctx.fillStyle = l.color; ctx.textBaseline = 'bottom';
          ctx.fillText(`${l.label} (${this._fmt(l.price)})`, x1 + 4 * hr, y - 2 * vr);
          ctx.globalAlpha = 1;
        }
        // trend line between the two anchors
        if (it.xa != null && it.xb != null && it.ya != null && it.yb != null) {
          ctx.strokeStyle = 'rgba(232,232,238,0.6)'; ctx.setLineDash([3 * hr, 3 * hr]); ctx.lineWidth = Math.max(1, Math.round(hr));
          ctx.beginPath(); ctx.moveTo(it.xa * hr, it.ya * vr); ctx.lineTo(it.xb * hr, it.yb * vr); ctx.stroke(); ctx.setLineDash([]);
          ctx.fillStyle = '#e8e8ee';
          for (const [x, y] of [[it.xa, it.ya], [it.xb, it.yb]]) { ctx.beginPath(); ctx.arc(x * hr, y * vr, 3 * hr, 0, Math.PI * 2); ctx.fill(); }
        }
      }
    });
  }
}

class FibPaneView {
  constructor(src) { this._src = src; this._items = []; }
  update() {
    const { _chart: chart, _series: series, _fibs: fibs, _preview: preview, _timeToLogical: t2l, _ext: ext, _selected: sel } = this._src;
    this._items = [];
    if (!chart || !series || !t2l) return;
    const ts = chart.timeScale();
    // logicalToCoordinate only handles whole bar indexes → interpolate between neighbouring bars
    const toX = (t) => {
      const l = t2l(t); if (l == null) return null;
      const i = Math.floor(l), f = l - i;
      const x0 = ts.logicalToCoordinate(i); if (x0 == null) return null;
      if (!f) return x0;
      const x1 = ts.logicalToCoordinate(i + 1);
      return x1 == null ? x0 : x0 + (x1 - x0) * f;
    };
    for (const f of [...fibs, ...(preview ? [{ ...preview, preview: true }] : [])]) {
      const xa = toX(f.a_time), xb = toX(f.b_time);
      if (xa == null && xb == null) continue;
      const levels = fibPrices(+f.a_price, +f.b_price, ext).map((l) => ({ ...l, y: series.priceToCoordinate(l.price) }));
      this._items.push({ x1: Math.min(xa ?? xb, xb ?? xa), xa, xb, ya: series.priceToCoordinate(+f.a_price), yb: series.priceToCoordinate(+f.b_price), levels, preview: !!f.preview, selected: f.id && f.id === sel });
    }
  }
  renderer() { return new FibRenderer(this._items, this._src._fmt); }
  zOrder() { return 'top'; }
}

export class FibPrimitive {
  constructor(fmt) { this._fibs = []; this._preview = null; this._ext = false; this._selected = null; this._fmt = fmt; this._timeToLogical = null; this._views = [new FibPaneView(this)]; }
  attached({ chart, series, requestUpdate }) { this._chart = chart; this._series = series; this._requestUpdate = requestUpdate; }
  detached() { this._chart = null; this._series = null; this._requestUpdate = null; }
  updateAllViews() { this._views.forEach((v) => v.update()); }
  paneViews() { return this._views; }
  set({ fibs, preview, ext, selected, timeToLogical }) {
    if (fibs !== undefined) this._fibs = fibs || [];
    if (preview !== undefined) this._preview = preview;
    if (ext !== undefined) this._ext = ext;
    if (selected !== undefined) this._selected = selected;
    if (timeToLogical !== undefined) this._timeToLogical = timeToLogical;
    this._requestUpdate?.();
  }
}

/** Map a unix time to a (fractional) logical bar index for the given candles (works for times off either end). */
export function makeTimeToLogical(candles) {
  return (t) => {
    const n = candles.length; if (!n) return null;
    const step = n > 1 ? candles[n - 1].time - candles[n - 2].time : 60;
    if (t <= candles[0].time) return (t - candles[0].time) / step;
    if (t >= candles[n - 1].time) return n - 1 + (t - candles[n - 1].time) / step;
    let lo = 0, hi = n - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (candles[m].time <= t) lo = m; else hi = m - 1; }
    return lo + (t - candles[lo].time) / step;
  };
}
