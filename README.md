# Trading Bro ⚡

Futures crypto signal app — live charts, indicators, and **buy/sell limit-order triggers**, with a kanban trade board. React (Vite) + Supabase. Deploys to Vercel.

## Features
- **Login** — Supabase email/password auth (sign up, sign in, password reset).
- **Live chart** — USDⓈ-M perpetual futures from **Binance** (default) with automatic **Bybit** fallback. Read-only public data — no API keys, no orders. Timeframes: 1m · 5m · 15m · 1H · 4H · 1D.
- **Chart legend** — top-left: colour key and value for each moving average (EMA 9 yellow = fast, EMA 21 blue = slow, EMA 200 white dashed = trend; Bollinger / VWAP when on); values follow the cursor.
- **Indicators** (toggle chips) — EMA 9/21, EMA 200, Bollinger Bands, VWAP, Volume, RSI pane, MACD pane, signal markers.
- **Fair Value Gaps (FVG)** — chart display only: 3-candle imbalance zones (green = bullish, red = bearish) with a dashed midpoint line; zones fade when filled. Gaps smaller than 0.1× ATR are ignored. Toggle "FVG" / "Filled FVGs"; the row above the chart shows the nearest unfilled gap below and above price. Not used by the signal engine.
- **Order blocks** — chart display only (Smart Money Concepts): when a candle closes beyond the latest swing high/low (10-candle pivots), the last opposite candle before the break is marked (blue = bullish, orange = bearish, labelled "OB", dashed midpoint). Status: active → tested → broken (a close through the zone). Toggle "Order blocks" / "Broken OBs"; only blocks from the last 50/100/200 candles (default 100) or all are shown; the row above the chart shows the nearest active block below and above price.
- **Fibonacci drawing tool** — tap 📐 Fib, click the swing start then the swing end (Esc cancels). Levels 0 / 0.236 / 0.382 / 0.5 / 0.618 / 0.786 / 1 with the 0.5–0.618 golden pocket shaded; optional 1.272 / 1.618 extension targets. Magnet snaps to the candle's open/high/low/close. Drawings are saved to your account (Supabase `drawings`), sync across devices and show on every timeframe of that coin.
- **Buy / Sell triggers** — on each closed candle the engine scores EMA cross, trend (EMA 200), RSI, MACD and Bollinger. A score ≥ 60% fires a **BUY LIMIT** or **SELL LIMIT** with entry, stop loss (ATR-based), take profit (reward:risk), and position size from your risk %. Saved to Supabase, with in-app toast, sound and browser notification.
- **Exit alerts** — every trigger states where to buy in, take profit and cut loss. If you hold a position and an opposite trigger fires, you get an **EXIT NOW** alert.
- **Trade Board** — kanban columns by stage (Watching → Limit Set → In Position → Closed), each card with a due date (overdue / due-soon highlighting), drag & drop, filters (side, due, search, sort). Auto-moves cards when the limit fills and when SL/TP is hit, and records P&L.
- **History** (`/history`) — closed trades with profit/loss, entry/exit, % move and ROE, opened/closed date & time in SGT, and time held. Filter by range (today, 7 days, 30 days, 1 year, all), group P&L by day / week / month / year (click a period to drill in), plus symbol, side, profit/loss and sort. Summary: net P&L, win rate, average profit/loss, profit factor, best/worst.
- **Signals history** — filter by symbol, side, status, min confidence.
- **Settings** — account size, risk %, leverage, and every strategy parameter.

> Signals are indicator-based and informational only — not financial advice. The app does not place orders; you place the limit order on your exchange.

## Strategy v2 (grade-S framework)
- **Signals** — EMA cross, RSI, MACD, Bollinger, EMA200 plus independent filters: **higher-timeframe trend** (15m→4H, 1H→4H, 4H→1D, no lookahead), **ADX regime** (skips ranging markets), **volume confirmation**. Blocked setups show *why* they were filtered.
- **Entries/exits** — limit at an EMA21 pullback, stop beyond swing structure (+0.2 ATR, clamped 0.75–3 ATR), **TP1 at 1R (50%) → stop to breakeven → ATR trailing runner**, time stop.
- **Backtest** (`/backtest`) — paged history (Binance/Bybit), simulates the exact live rules with maker/taker fees, slippage and funding; conservative same-candle handling. Reports expectancy (R), profit factor, max drawdown, SQN, in-sample vs out-of-sample, per-coin results, exit breakdown, equity curve and an **S–F grade**. Results calibrate the live score ("this band won 58%, +0.3R").
- **Tradable markets only** — signals appear only for coin/timeframe pairs whose latest backtest (same strategy + minimum score, 30+ trades) graded B or better (configurable S/A/B/C/off). Markets list shows each coin's grade; stale backtests (>14 days) are flagged. Backtests support up to 10,000 candles.
- **Risk guardrails** — daily loss limit (R) and losing-streak pause, max open positions and total open risk (crypto treated as one correlated bucket), leverage capped so liquidation sits beyond the stop, news blackout windows, optional weekend filter, funding-rate crowding warning. Overrides are logged on the trade.
- **Journal** — paper/live mode, R-multiple, best/worst excursion (MFE/MAE), fees; History "What's working" breakdown by coin, timeframe, side, SGT hour, weekday and score band.

## Strategy v3 — 4H Trend Rider (research summary)
Researched on real Binance history (10 coins: BTC ETH SOL BNB XRP ADA DOGE AVAX LINK DOT; 4H 2017–Nov 2026; 1H 2022–2026; 15m 2025–2026) with Bitunix fees (0.02% maker / 0.06% taker), 0.02% stop slippage and 0.01%/8h funding. Ideas were chosen on 2022–2024 data and checked once on 2025–26.

| 4H, all 10 coins | Trades | Avg result | Profit factor |
|---|---|---|---|
| Classic | 3,538 | +0.07R (2025–26: +0.01R) | 1.11 |
| v2 | 4,174 | +0.05R (2025–26: +0.01R) | 1.11 |
| **v3** | 3,130 | **+0.17R (2025–26: +0.06R)** | **1.31** |

On 15m and 1H every strategy tested was break-even or negative after fees. v3: ~35% win rate, positive in 7 of 9 full years (losing years: 2022 and 2026 so far), all 10 coins positive overall. Expect long losing streaks. Not a grade-S system.

## Database (Supabase)
Schema in `supabase/migrations/0001_init.sql` (already applied to project `fddkiefcrduaqzjtubyn`):

| Table | Purpose |
|---|---|
| `profiles` | 1:1 with `auth.users` — defaults, account size, risk %, leverage |
| `strategies` | Signal-engine parameters (one default per user) |
| `watchlist` | Symbols per user |
| `signals` | Generated buy/sell limit triggers (entry, SL, TP, confidence, reasons, status, expiry) |
| `trade_setups` | Kanban cards: stage, side, limit/SL/TP1, qty, leverage, **due_at**, exit, P&L, R, MAE/MFE, paper/live |
| `backtests` | Saved backtest metrics, out-of-sample metrics, score calibration and grade |
| `market_events` | News blackout windows |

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
