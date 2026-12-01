import { useEffect, useRef, useState } from 'react';
import { supabase } from './lib/supabase.js';
import { useUserData } from './hooks/useUserData.js';
import { useTickers } from './hooks/useMarket.js';
import { notify, onToast } from './lib/notify.js';
import { fmtPrice, baseAsset, fmtUsd, fmtSgt } from './lib/format.js';
import { fmtDuration } from './lib/signals.js';
import Auth from './components/Auth.jsx';
import TradeView from './components/TradeView.jsx';
import Board from './components/Board.jsx';
import Backtest from './components/Backtest.jsx';
import { manageStep } from './lib/risk.js';
import SignalsView from './components/SignalsView.jsx';
import Settings from './components/Settings.jsx';
import History from './components/History.jsx';
import SetupModal from './components/SetupModal.jsx';

const TABS = [['trade', 'Trade', '📈'], ['board', 'Board', '🗂️'], ['signals', 'Signals', '⚡'], ['history', 'History', '🕘'], ['backtest', 'Backtest', '🧪'], ['settings', 'Settings', '⚙️']];
// Each tab is its own page/URL: /, /board, /signals, /history, /backtest, /settings
const pathOf = (tab) => (tab === 'trade' ? '/' : `/${tab}`);
const tabOf = (path) => TABS.find(([k]) => pathOf(k) === path.replace(/\/+$/, '') || (k === 'trade' && path === '/'))?.[0] || 'trade';

function useRoute() {
  const [tab, setTabState] = useState(() => tabOf(window.location.pathname));
  useEffect(() => {
    const onPop = () => setTabState(tabOf(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const setTab = (t) => {
    if (pathOf(t) !== window.location.pathname) window.history.pushState({}, '', pathOf(t));
    setTabState(t); window.scrollTo(0, 0);
  };
  useEffect(() => { document.title = `${TABS.find(([k]) => k === tab)[1]} · Trading Bro`; }, [tab]);
  return [tab, setTab];
}

export default function App() {
  const [session, setSession] = useState(undefined);
  const [recovery, setRecovery] = useState(false);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((evt, s) => { setSession(s); if (evt === 'PASSWORD_RECOVERY') setRecovery(true); });
    return () => sub.subscription.unsubscribe();
  }, []);
  if (session === undefined) return <div className="splash">⚡</div>;
  if (!session) return <Auth />;
  if (recovery) return <NewPassword onDone={() => setRecovery(false)} />;
  return <Main user={session.user} />;
}

function Main({ user }) {
  const data = useUserData(user);
  const source = data.profile?.data_source === 'bybit' ? 'bybit' : 'binance';
  const tickers = useTickers(source, 8000);
  const [tab, setTab] = useRoute();
  const [symbol, setSymbol] = useState('BTCUSDT');
  const [tf, setTf] = useState('15m');
  const [modal, setModal] = useState(null);
  const [toasts, setToasts] = useState([]);
  const initDefaults = useRef(false);
  const timeStopSent = useRef(new Set());

  useEffect(() => {
    if (data.profile && !initDefaults.current) {
      initDefaults.current = true;
      setSymbol(data.profile.default_symbol); setTf(data.profile.default_timeframe);
    }
  }, [data.profile]);

  useEffect(() => onToast((t) => {
    setToasts((x) => [...x, t]);
    setTimeout(() => setToasts((x) => x.filter((y) => y.id !== t.id)), 7000);
  }), []);

  // Live trade manager: limit fills → TP1 partial + breakeven → trailing stop → close; time-stop alerts; MAE/MFE journal
  useEffect(() => {
    if (!Object.keys(tickers).length) return;
    data.setups.forEach((s) => {
      const px = tickers[s.symbol]?.price; if (!px) return;
      const L = s.side === 'long', name = `${baseAsset(s.symbol)} ${L ? 'LONG' : 'SHORT'}${s.is_paper === false ? '' : ' (paper)'}`;
      const step = manageStep(s, px, data.strategy);
      if (step) {
        data.updateSetup(s.id, step.patch);
        for (const ev of step.events) {
          if (ev.kind === 'fill') {
            const holdMs = (s.hold_minutes || 0) * 60000;
            notify(`Limit filled · ${name}`, `${L ? 'Bought' : 'Sold'} @ ${fmtPrice(+s.limit_price)}. Set stop ${fmtPrice(+s.stop_loss)}${s.tp1 ? ` and TP1 ${fmtPrice(+s.tp1)} (${s.tp1_pct ?? 50}%)` : ` / TP ${fmtPrice(+s.take_profit)}`}.${holdMs ? ` Time stop: ${fmtDuration(holdMs)}.` : ''}`, 'info');
          } else if (ev.kind === 'tp1') {
            notify(`TP1 hit · ${name}`, `Close ${s.tp1_pct ?? 50}% @ ${fmtPrice(ev.price)} and move your stop to breakeven ${fmtPrice(+s.limit_price)}.`, 'win');
          } else if (ev.kind === 'trail') {
            notify(`Move stop · ${name}`, `Trail your stop to ${fmtPrice(ev.price)} to lock in profit.`, 'info');
          } else if (ev.kind === 'close') {
            const p = step.patch, label = { stop: 'Stop loss hit', breakeven: 'Breakeven stop hit', trail: 'Trailing stop hit', target: 'Take profit hit' }[ev.reason];
            notify(`${label} · ${name}`, `${L ? 'Sell' : 'Buy back'} @ ${fmtPrice(ev.price)} · P&L ${fmtUsd(p.pnl)} (${p.r_multiple >= 0 ? '+' : ''}${p.r_multiple}R)`, p.pnl >= 0 ? 'win' : 'loss');
          }
        }
      }
      if (s.stage === 'in_position' && s.hold_minutes && s.filled_at && Date.now() > new Date(s.filled_at).getTime() + s.hold_minutes * 60000 && !timeStopSent.current.has(s.id)) {
        timeStopSent.current.add(s.id);
        notify(`Time stop · ${name}`, `Held ${fmtDuration(s.hold_minutes * 60000)} without hitting the stop or target. Close near ${fmtPrice(px)}.`, 'loss');
      }
    });
  }, [tickers]); // eslint-disable-line

  const overdue = data.setups.filter((s) => s.stage !== 'closed' && s.due_at && new Date(s.due_at) < new Date()).length;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">⚡ Trading Bro</div>
        <nav className="tabs">
          {TABS.map(([k, label]) => (
            <a key={k} href={pathOf(k)} className={`tab ${tab === k ? 'active' : ''}`} onClick={(e) => { e.preventDefault(); setTab(k); }}>
              {label}{k === 'board' && overdue > 0 && <span className="dotn">{overdue}</span>}
            </a>
          ))}
        </nav>
        <SgtClock />
        <div className="who muted small">{data.profile?.display_name || user.email}</div>
      </header>

      {data.error && <div className="error banner" onClick={data.clearError}>{data.error} (tap to dismiss)</div>}

      <main className="content">
        {tab === 'trade' && <TradeView data={data} tickers={tickers} source={source} symbol={symbol} setSymbol={setSymbol} tf={tf} setTf={setTf} onNewSetup={(init) => setModal(init)} goBacktest={() => setTab('backtest')} />}
        {tab === 'board' && <Board data={data} tickers={tickers} onEdit={(s) => setModal(s)} onNew={(s) => setModal(s)} />}
        {tab === 'signals' && <SignalsView data={data} tickers={tickers} onOpen={(s) => { setSymbol(s.symbol); setTf(s.timeframe); setTab('trade'); }} />}
        {tab === 'history' && <History data={data} />}
        {tab === 'backtest' && <Backtest data={data} />}
        {tab === 'settings' && <Settings data={data} user={user} onSignOut={() => supabase.auth.signOut()} />}
      </main>

      <nav className="bottom-nav">
        {TABS.map(([k, label, icon]) => (
          <a key={k} href={pathOf(k)} className={tab === k ? 'active' : ''} onClick={(e) => { e.preventDefault(); setTab(k); }}><span>{icon}</span>{label}</a>
        ))}
      </nav>

      {modal && <SetupModal initial={modal} data={data} onClose={() => setModal(null)} />}

      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`} onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))}>
            <div className={`toast-icon ${t.kind}`}>{t.kind === 'loss' ? '✕' : '✓'}</div>
            <div><b>{t.title}</b><div className="small">{t.body}</div></div>
          </div>
        ))}
      </div>
    </div>
  );
}

function NewPassword({ onDone }) {
  const [pw, setPw] = useState(''); const [err, setErr] = useState('');
  return (
    <div className="auth-wrap"><form className="auth card stack" onSubmit={async (e) => {
      e.preventDefault(); const { error } = await supabase.auth.updateUser({ password: pw });
      if (error) setErr(error.message); else onDone();
    }}>
      <h2>Set a new password</h2>
      <input type="password" minLength={6} required value={pw} onChange={(e) => setPw(e.target.value)} placeholder="New password" />
      <button className="btn primary big">Update password</button>
      {err && <div className="error small">{err}</div>}
    </form></div>
  );
}

function SgtClock() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);
  return <div className="clock">{fmtSgt(now, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })} <span>SGT</span></div>;
}
