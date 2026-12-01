# Trading Bro ⚡

Futures crypto signal app — live charts, indicators, and **buy/sell limit-order triggers**, with a kanban trade board. React (Vite) + Supabase. Deploys to Vercel.

## Features
- **Login** — Supabase email/password auth (sign up, sign in, password reset).
- **Live chart** — perpetual futures from **Crypto.com Exchange** (default), Binance or Bybit, with automatic fallback. Read-only public data — no API keys, no orders. `api/cdc.js` is a read-only Vercel proxy used only if the browser blocks direct Crypto.com calls. Timeframes: 1m · 5m · 15m · 1H · 4H · 1D.
- **Indicators** (toggle chips) — EMA 9/21, EMA 200, Bollinger Bands, VWAP, Volume, RSI pane, MACD pane, signal markers.
- **Buy / Sell triggers** — on each closed candle the engine scores EMA cross, trend (EMA 200), RSI, MACD and Bollinger. A score ≥ 60% fires a **BUY LIMIT** or **SELL LIMIT** with entry, stop loss (ATR-based), take profit (reward:risk), and position size from your risk %. Saved to Supabase, with in-app toast, sound and browser notification.
- **Exit alerts** — every trigger states where to buy in, take profit and cut loss. If you hold a position and an opposite trigger fires, you get an **EXIT NOW** alert.
- **Trade Board** — kanban columns by stage (Watching → Limit Set → In Position → Closed), each card with a due date (overdue / due-soon highlighting), drag & drop, filters (side, due, search, sort). Auto-moves cards when the limit fills and when SL/TP is hit, and records P&L.
- **History** (`/history`) — closed trades with profit/loss, entry/exit, % move and ROE, opened/closed date & time in SGT, and time held. Filter by range (today, 7 days, 30 days, 1 year, all), group P&L by day / week / month / year (click a period to drill in), plus symbol, side, profit/loss and sort. Summary: net P&L, win rate, average profit/loss, profit factor, best/worst.
- **Signals history** — filter by symbol, side, status, min confidence.
- **Settings** — account size, risk %, leverage, and every strategy parameter.

> Signals are indicator-based and informational only — not financial advice. The app does not place orders; you place the limit order on your exchange.

## Database (Supabase)
Schema in `supabase/migrations/0001_init.sql` (already applied to project `fddkiefcrduaqzjtubyn`):

| Table | Purpose |
|---|---|
| `profiles` | 1:1 with `auth.users` — defaults, account size, risk %, leverage |
| `strategies` | Signal-engine parameters (one default per user) |
| `watchlist` | Symbols per user |
| `signals` | Generated buy/sell limit triggers (entry, SL, TP, confidence, reasons, status, expiry) |
| `trade_setups` | Kanban cards: stage, side, limit/SL/TP, qty, leverage, **due_at**, exit, P&L |

All tables use Row Level Security (`user_id = auth.uid()`). A trigger seeds a profile, default strategy and starter watchlist on sign-up. `signals` and `trade_setups` are on Supabase Realtime.

## Run locally
```bash
npm install
npm run dev      # http://localhost:5173
npm test         # indicator & signal-engine tests
```
Supabase credentials default to the project's publishable key (safe for the browser; RLS protects data). Override with `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` (see `.env.example`).

## Deploy to Vercel
1. Import this repo in Vercel — framework **Vite** is detected (`vercel.json` included; SPA rewrites configured).
2. (Optional) add the two `VITE_SUPABASE_*` env vars.
3. In Supabase → **Authentication → URL Configuration**, set **Site URL** to your Vercel URL and add it to **Redirect URLs** (needed for email confirmation and password reset links).
