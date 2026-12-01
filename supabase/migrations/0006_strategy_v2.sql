-- 0006: Strategy v2 — filters, structure exits, costs, risk guardrails, journal, backtests, events

-- Strategy parameters
alter table public.strategies
  add column htf_filter boolean not null default true,
  add column adx_min numeric(5,2) not null default 20,
  add column volume_filter boolean not null default true,
  add column swing_lookback int not null default 10,
  add column tp1_r numeric(5,2) not null default 1.0,
  add column tp1_pct int not null default 50 check (tp1_pct between 0 and 100),
  add column trail_atr_mult numeric(5,2) not null default 2.5,
  add column maker_fee_pct numeric(6,4) not null default 0.02,
  add column taker_fee_pct numeric(6,4) not null default 0.05,
  add column slippage_pct numeric(6,4) not null default 0.02,
  add column funding_pct_8h numeric(6,4) not null default 0.01;

-- Risk guardrails (per user)
alter table public.profiles
  add column daily_loss_limit_r numeric(5,2) not null default 2,
  add column max_consec_losses int not null default 3,
  add column max_open_positions int not null default 2,
  add column max_open_risk_r numeric(5,2) not null default 2,
  add column weekend_filter boolean not null default false,
  add column mmr_pct numeric(5,3) not null default 0.5,
  add column paper_mode boolean not null default true;

-- Signals: extra plan + context
alter table public.signals
  add column tp1 numeric(24,8),
  add column atr numeric(24,8),
  add column htf_trend text,
  add column adx numeric(6,2),
  add column flags text[] not null default '{}';

-- Trade journal + live management state
alter table public.trade_setups
  add column is_paper boolean not null default true,
  add column tp1 numeric(24,8),
  add column tp1_pct int not null default 50,
  add column tp1_hit boolean not null default false,
  add column initial_stop numeric(24,8),
  add column atr_at_entry numeric(24,8),
  add column trail_mult numeric(5,2),
  add column peak_price numeric(24,8),
  add column r_multiple numeric(8,3),
  add column mae_r numeric(8,3),
  add column mfe_r numeric(8,3),
  add column fees numeric(18,4),
  add column score int;

-- Backtest results
create table public.backtests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  symbol text not null,
  timeframe text not null,
  bars int not null,
  source text,
  params jsonb not null,
  metrics jsonb not null,
  oos_metrics jsonb,
  calibration jsonb,
  grade text,
  created_at timestamptz not null default now()
);
create index backtests_user_sym_tf_idx on public.backtests(user_id, symbol, timeframe, created_at desc);
alter table public.backtests enable row level security;
create policy "own backtests" on public.backtests for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- High-impact news events (blackout windows)
create table public.market_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  starts_at timestamptz not null,
  window_before_min int not null default 60,
  window_after_min int not null default 60,
  created_at timestamptz not null default now()
);
create index market_events_user_time_idx on public.market_events(user_id, starts_at);
alter table public.market_events enable row level security;
create policy "own events" on public.market_events for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
