-- Trading Bro schema (applied to Supabase project fddkiefcrduaqzjtubyn)

-- Enums
create type public.trade_side as enum ('long','short');
create type public.setup_stage as enum ('watching','limit_set','in_position','closed');
create type public.signal_status as enum ('active','taken','expired','dismissed');

-- Profiles (1:1 with auth.users)
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  default_symbol text not null default 'BTCUSDT',
  default_timeframe text not null default '15m',
  account_size numeric(18,2) not null default 1000,
  risk_per_trade_pct numeric(5,2) not null default 1.00 check (risk_per_trade_pct > 0 and risk_per_trade_pct <= 100),
  default_leverage int not null default 5 check (default_leverage between 1 and 125),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Strategy parameters for the signal engine
create table public.strategies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null default 'EMA + RSI + MACD',
  ema_fast int not null default 9,
  ema_slow int not null default 21,
  ema_trend int not null default 200,
  rsi_period int not null default 14,
  rsi_overbought int not null default 70,
  rsi_oversold int not null default 30,
  atr_period int not null default 14,
  atr_sl_mult numeric(5,2) not null default 1.5,
  reward_risk numeric(5,2) not null default 2.0,
  limit_offset_atr numeric(5,2) not null default 0.25,
  is_default boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index strategies_one_default_per_user on public.strategies(user_id) where is_default;

-- Watchlist
create table public.watchlist (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  symbol text not null,
  created_at timestamptz not null default now(),
  unique (user_id, symbol)
);

-- Generated buy/sell signals (limit-order recommendations)
create table public.signals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  symbol text not null,
  timeframe text not null,
  side public.trade_side not null,
  limit_price numeric(24,8) not null,
  stop_loss numeric(24,8) not null,
  take_profit numeric(24,8) not null,
  confidence int not null check (confidence between 0 and 100),
  reasons text[] not null default '{}',
  status public.signal_status not null default 'active',
  candle_time timestamptz not null,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, symbol, timeframe, side, candle_time)
);
create index signals_user_created_idx on public.signals(user_id, created_at desc);

-- Kanban trade setups (cards by stage, with a due date)
create table public.trade_setups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  signal_id uuid references public.signals(id) on delete set null,
  symbol text not null,
  timeframe text not null default '15m',
  side public.trade_side not null,
  stage public.setup_stage not null default 'watching',
  limit_price numeric(24,8),
  stop_loss numeric(24,8),
  take_profit numeric(24,8),
  quantity numeric(24,8),
  leverage int not null default 5 check (leverage between 1 and 125),
  due_at timestamptz,
  exit_price numeric(24,8),
  pnl numeric(18,2),
  notes text,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index trade_setups_user_stage_idx on public.trade_setups(user_id, stage, sort_order);
create index trade_setups_signal_idx on public.trade_setups(signal_id);

-- updated_at trigger
create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end; $$;

create trigger profiles_updated before update on public.profiles for each row execute function public.set_updated_at();
create trigger strategies_updated before update on public.strategies for each row execute function public.set_updated_at();
create trigger trade_setups_updated before update on public.trade_setups for each row execute function public.set_updated_at();

-- New user bootstrap: profile + default strategy + starter watchlist
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email,'@',1)));
  insert into public.strategies (user_id) values (new.id);
  insert into public.watchlist (user_id, symbol)
  values (new.id,'BTCUSDT'),(new.id,'ETHUSDT'),(new.id,'SOLUSDT');
  return new;
end; $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- RLS
alter table public.profiles enable row level security;
alter table public.strategies enable row level security;
alter table public.watchlist enable row level security;
alter table public.signals enable row level security;
alter table public.trade_setups enable row level security;

create policy "own profile select" on public.profiles for select to authenticated using ((select auth.uid()) = id);
create policy "own profile update" on public.profiles for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

create policy "own strategies" on public.strategies for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own watchlist" on public.watchlist for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own signals" on public.signals for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own setups" on public.trade_setups for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Realtime for the board
alter publication supabase_realtime add table public.trade_setups;
alter publication supabase_realtime add table public.signals;

-- 0002: market data source preference
alter table public.profiles
  add column data_source text not null default 'cryptocom'
  check (data_source in ('cryptocom','binance','bybit'));

-- 0003: trigger price for limit orders
alter table public.signals add column trigger_price numeric(24,8);
alter table public.trade_setups add column trigger_price numeric(24,8);

-- 0004: holding period / time stop
alter table public.signals add column hold_minutes int;
alter table public.trade_setups add column hold_minutes int;
alter table public.trade_setups add column filled_at timestamptz;

-- 0005: closed_at for trade history
alter table public.trade_setups add column closed_at timestamptz;
update public.trade_setups set closed_at = updated_at where stage = 'closed' and closed_at is null;
create or replace function public.set_closed_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.stage = 'closed' and (old.stage is distinct from 'closed') and new.closed_at is null then
    new.closed_at = now();
  elsif new.stage <> 'closed' then
    new.closed_at = null;
  end if;
  return new;
end; $$;
create trigger trade_setups_closed_at before insert or update on public.trade_setups
for each row execute function public.set_closed_at();
create index trade_setups_user_closed_idx on public.trade_setups(user_id, closed_at desc) where stage = 'closed';
