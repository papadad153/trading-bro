export function fmtPrice(n) {
  if (n == null || isNaN(n)) return '—';
  const a = Math.abs(n);
  const d = a >= 1000 ? 2 : a >= 1 ? 4 : a >= 0.01 ? 5 : 8;
  return n.toLocaleString('en-US', { minimumFractionDigits: Math.min(d, 2), maximumFractionDigits: d });
}
export const fmtUsd = (n) => (n == null || isNaN(n) ? '—' : `${n < 0 ? '-' : ''}$${fmtPrice(Math.abs(n))}`);
/** Money (P&L): always 2 decimals with thousands separators. */
export const fmtMoney = (n) => (n == null || isNaN(n) ? '—' : `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
export const fmtPct = (n) => (n == null || isNaN(n) ? '—' : `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`);
export function fmtCompact(n) {
  if (n == null) return '—';
  return '$' + Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}
export const baseAsset = (sym) => sym.replace(/USDT$|USDC$|USD$/, '');
// All times in the app are shown in Singapore time (SGT, UTC+8, no daylight saving),
// regardless of the device's timezone. Data is stored in UTC.
export const TZ = 'Asia/Singapore';
const SGT_OFFSET_MS = 8 * 3600e3;

export const fmtSgt = (dateLike, opts = { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) =>
  new Date(dateLike).toLocaleString('en-SG', { timeZone: TZ, ...opts });

export function fmtDue(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  const diff = d - new Date();
  return { label: fmtSgt(d), overdue: diff < 0, soon: diff >= 0 && diff < 864e5 };
}
/** ISO (UTC) → "YYYY-MM-DDTHH:mm" in SGT for <input type="datetime-local"> */
export const toLocalInput = (iso) => (iso ? new Date(new Date(iso).getTime() + SGT_OFFSET_MS).toISOString().slice(0, 16) : '');
/** "YYYY-MM-DDTHH:mm" entered as SGT → ISO (UTC) */
export const fromSgtInput = (v) => (v ? new Date(`${v}:00+08:00`).toISOString() : null);

/** Chart axis/crosshair formatters (chart times are UTC seconds). */
export const chartTime = (t) => `${fmtSgt(t * 1000, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })} SGT`;
export function chartTick(t, type) {
  const d = t * 1000;
  if (type === 0) return fmtSgt(d, { year: 'numeric' });
  if (type === 1) return fmtSgt(d, { month: 'short' });
  if (type === 2) return fmtSgt(d, { day: 'numeric', month: 'short' });
  return fmtSgt(d, { hour: '2-digit', minute: '2-digit', hour12: false });
}
