export function fmtPrice(n) {
  if (n == null || isNaN(n)) return '—';
  const a = Math.abs(n);
  const d = a >= 1000 ? 2 : a >= 1 ? 4 : a >= 0.01 ? 5 : 8;
  return n.toLocaleString('en-US', { minimumFractionDigits: Math.min(d, 2), maximumFractionDigits: d });
}
export const fmtUsd = (n) => (n == null || isNaN(n) ? '—' : `${n < 0 ? '-' : ''}$${fmtPrice(Math.abs(n))}`);
export const fmtPct = (n) => (n == null || isNaN(n) ? '—' : `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`);
export function fmtCompact(n) {
  if (n == null) return '—';
  return '$' + Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}
export const baseAsset = (sym) => sym.replace(/USDT$|USDC$|USD$/, '');
export function fmtDue(iso) {
  if (!iso) return null;
  const d = new Date(iso), now = new Date();
  const diff = d - now;
  const opts = { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' };
  return { label: d.toLocaleString('en-SG', opts), overdue: diff < 0, soon: diff >= 0 && diff < 864e5 };
}
export const toLocalInput = (iso) => {
  if (!iso) return '';
  const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};
