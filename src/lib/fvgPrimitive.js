// Lightweight-charts series primitive that draws price zones as shaded boxes:
//  • Fair Value Gaps (green/red, dashed midpoint line — the "consequent encroachment" level)
//  • Order blocks (blue/orange, labelled "OB", dashed midpoint)

const STYLE = {
  fvg_bull: { fill: 'rgba(46,194,126,0.13)', fillDone: 'rgba(46,194,126,0.05)', edge: 'rgba(46,194,126,0.55)', mid: 'rgba(46,194,126,0.8)' },
  fvg_bear: { fill: 'rgba(255,59,92,0.13)', fillDone: 'rgba(255,59,92,0.05)', edge: 'rgba(255,59,92,0.55)', mid: 'rgba(255,59,92,0.8)' },
  ob_bull: { fill: 'rgba(93,173,226,0.16)', fillDone: 'rgba(93,173,226,0.05)', edge: 'rgba(93,173,226,0.8)', mid: 'rgba(93,173,226,0.9)', label: 'Bull OB' },
  ob_bear: { fill: 'rgba(255,159,67,0.16)', fillDone: 'rgba(255,159,67,0.05)', edge: 'rgba(255,159,67,0.8)', mid: 'rgba(255,159,67,0.9)', label: 'Bear OB' },
};

class FvgRenderer {
  constructor(rects) { this._rects = rects; }
  draw(target) {
    target.useBitmapCoordinateSpace(({ context: ctx, bitmapSize, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
      for (const r of this._rects) {
        const x1 = Math.round(r.x1 * hr);
        const x2 = r.x2 == null ? bitmapSize.width : Math.round(r.x2 * hr);
        const y1 = Math.round(Math.min(r.yTop, r.yBottom) * vr), y2 = Math.round(Math.max(r.yTop, r.yBottom) * vr);
        if (x2 <= 0 || x1 >= bitmapSize.width || x2 - x1 < 1) continue;
        const s = STYLE[`${r.kind}_${r.type}`];
        ctx.fillStyle = r.filled ? s.fillDone : s.fill;
        ctx.fillRect(x1, y1, x2 - x1, Math.max(1, y2 - y1));
        if (!r.filled) {
          ctx.strokeStyle = s.edge; ctx.lineWidth = Math.max(1, Math.round(hr));
          ctx.beginPath(); ctx.moveTo(x1, y1 + 0.5); ctx.lineTo(x2, y1 + 0.5); ctx.moveTo(x1, y2 - 0.5); ctx.lineTo(x2, y2 - 0.5); ctx.stroke();
          const ym = Math.round(((r.yTop + r.yBottom) / 2) * vr) + 0.5;
          ctx.strokeStyle = s.mid; ctx.setLineDash([4 * hr, 4 * hr]);
          ctx.beginPath(); ctx.moveTo(x1, ym); ctx.lineTo(x2, ym); ctx.stroke(); ctx.setLineDash([]);
          if (s.label && y2 - y1 >= 11 * vr) {
            ctx.font = `${Math.round(10 * vr)}px Inter, system-ui, sans-serif`; ctx.fillStyle = s.edge; ctx.textBaseline = 'top';
            ctx.fillText(s.label + (r.tested ? ' ·tested' : ''), Math.max(x1, 0) + 4 * hr, y1 + 2 * vr);
          }
        }
      }
    });
  }
}

class FvgPaneView {
  constructor(source) { this._source = source; this._rects = []; }
  update() {
    const { _chart: chart, _series: series, _zones: zones } = this._source;
    this._rects = [];
    if (!chart || !series) return;
    const ts = chart.timeScale();
    for (const z of zones) {
      const x1 = ts.timeToCoordinate(z.startTime);
      if (x1 == null) continue;
      const done = z.status === 'filled' || z.status === 'broken';
      const endT = z.status === 'filled' ? z.filledTime : z.status === 'broken' ? z.brokenTime : null;
      const x2 = done && endT != null ? ts.timeToCoordinate(endT) : null;
      const yTop = series.priceToCoordinate(z.top), yBottom = series.priceToCoordinate(z.bottom);
      if (yTop == null || yBottom == null) continue;
      this._rects.push({ kind: z.kind || 'fvg', type: z.type, x1, x2, yTop, yBottom, filled: done, tested: z.status === 'tested' });
    }
  }
  renderer() { return new FvgRenderer(this._rects); }
  zOrder() { return 'bottom'; }
}

export class FvgPrimitive {
  constructor() { this._zones = []; this._chart = null; this._series = null; this._requestUpdate = null; this._views = [new FvgPaneView(this)]; }
  attached({ chart, series, requestUpdate }) { this._chart = chart; this._series = series; this._requestUpdate = requestUpdate; }
  detached() { this._chart = null; this._series = null; this._requestUpdate = null; }
  updateAllViews() { this._views.forEach((v) => v.update()); }
  paneViews() { return this._views; }
  setZones(zones) { this._zones = zones || []; this._requestUpdate?.(); }
}
