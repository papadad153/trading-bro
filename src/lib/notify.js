// Browser notifications + in-app toast + beep for buy/sell triggers.
const listeners = new Set();
export const onToast = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.connect(g); g.connect(ctx.destination);
    o.frequency.value = 880; g.gain.value = 0.08;
    o.start(); o.stop(ctx.currentTime + 0.18);
  } catch { /* ignore */ }
}

export function notify(title, body, kind = 'info') {
  listeners.forEach((fn) => fn({ id: Date.now() + Math.random(), title, body, kind }));
  beep();
  if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
    try { new Notification(title, { body }); } catch { /* ignore */ }
  }
}

export async function requestNotifications() {
  if (!('Notification' in window)) return 'unsupported';
  return Notification.requestPermission();
}
