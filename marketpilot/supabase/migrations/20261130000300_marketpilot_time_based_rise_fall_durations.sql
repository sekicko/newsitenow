begin;

alter table public.marketpilot_practice_trades
  drop constraint if exists marketpilot_practice_trades_duration_check,
  drop constraint if exists marketpilot_practice_trades_duration_unit_check;

alter table public.marketpilot_practice_trades
  add constraint marketpilot_practice_trades_duration_check
    check (duration between 1 and 60),
  add constraint marketpilot_practice_trades_duration_unit_check
    check (
      duration_unit in ('t', 's', 'm')
      and (duration_unit = 't' or contract_type in ('CALL', 'PUT'))
    );

create or replace function public.marketpilot_open_timed_practice_trade(
  p_trade_id text,
  p_account_type text,
  p_symbol text,
  p_contract_type text,
  p_barrier integer,
  p_duration integer,
  p_duration_unit text,
  p_stake numeric,
  p_quoted_payout numeric,
  p_entry_price numeric,
  p_entry_pip_size numeric,
  p_entry_digit integer,
  p_entry_epoch bigint
)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  updated_balance numeric;
begin
  if current_user_id is null then
    raise exception 'Authentication is required' using errcode = '42501';
  end if;
  if p_trade_id is null or length(p_trade_id) < 1 or length(p_trade_id) > 100
    or p_account_type is distinct from 'demo'
    or p_symbol is null or length(p_symbol) < 1
    or p_contract_type is null or p_contract_type not in ('CALL', 'PUT')
    or p_barrier is not null
    or p_duration_unit is null or p_duration_unit not in ('s', 'm')
    or p_duration is null or p_duration not between 1 and 60
    or p_stake is null or p_stake <= 0
    or p_quoted_payout is null or p_quoted_payout < 0
    or p_entry_price is null or p_entry_pip_size is null or p_entry_pip_size <= 0
    or p_entry_digit is null or p_entry_digit not between 0 and 9
    or p_entry_epoch is null then
    raise exception 'Invalid timed practice trade details' using errcode = '22023';
  end if;

  update public.marketpilot_wallets
  set balance = balance - p_stake, updated_at = pg_catalog.now()
  where user_id = current_user_id
    and account_type = 'demo'
    and balance >= p_stake
  returning balance into updated_balance;

  if updated_balance is null then
    raise exception 'Insufficient wallet balance' using errcode = 'P0001';
  end if;

  insert into public.marketpilot_practice_trades (
    id, user_id, account_type, symbol, contract_type, barrier, duration, duration_unit,
    stake, quoted_payout, entry_price, entry_pip_size, entry_digit, entry_epoch
  ) values (
    p_trade_id, current_user_id, 'demo', p_symbol, p_contract_type, null, p_duration, p_duration_unit,
    p_stake, p_quoted_payout, p_entry_price, p_entry_pip_size, p_entry_digit, p_entry_epoch
  );

  return updated_balance;
end;
$$;

revoke all on function public.marketpilot_open_timed_practice_trade(
  text, text, text, text, integer, integer, text, numeric, numeric, numeric, numeric, integer, bigint
) from public, anon, authenticated;
grant execute on function public.marketpilot_open_timed_practice_trade(
  text, text, text, text, integer, integer, text, numeric, numeric, numeric, numeric, integer, bigint
) to authenticated;

create or replace function public.marketpilot_settle_demo_practice_trade(
  p_trade_id text,
  p_account_type text,
  p_exit_price numeric,
  p_exit_pip_size numeric,
  p_exit_digit integer,
  p_exit_epoch bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  trade_row public.marketpilot_practice_trades%rowtype;
begin
  if p_account_type is distinct from 'demo' then
    raise exception 'This settlement endpoint is only for the Demo wallet' using errcode = '42501';
  end if;

  select trade.*
  into trade_row
  from public.marketpilot_practice_trades as trade
  where trade.user_id = auth.uid()
    and trade.id = p_trade_id
    and trade.account_type = 'demo'
  for update;

  if not found then
    raise exception 'Demo practice trade was not found' using errcode = 'P0002';
  end if;

  if trade_row.status = 'open'
    and trade_row.duration_unit in ('s', 'm')
    and (
      (trade_row.duration_unit = 's' and p_exit_epoch < trade_row.entry_epoch + trade_row.duration)
      or (
        trade_row.duration_unit = 'm'
        and p_exit_epoch < trade_row.entry_epoch + trade_row.duration * 60
      )
    ) then
    raise exception 'Timed trade cannot settle before its expiry' using errcode = '22023';
  end if;

  return public.marketpilot_settle_practice_trade(
    p_trade_id,
    p_account_type,
    p_exit_price,
    p_exit_pip_size,
    p_exit_digit,
    p_exit_epoch
  );
end;
$$;

revoke all on function public.marketpilot_settle_demo_practice_trade(text, text, numeric, numeric, integer, bigint)
  from public, anon, authenticated;
grant execute on function public.marketpilot_settle_demo_practice_trade(text, text, numeric, numeric, integer, bigint)
  to authenticated;

create or replace function public.marketpilot_open_real_timed_trade(
  p_user_id uuid,
  p_trade_id text,
  p_symbol text,
  p_contract_type text,
  p_barrier integer,
  p_duration integer,
  p_duration_unit text,
  p_stake numeric,
  p_quoted_payout numeric,
  p_entry_price numeric,
  p_entry_pip_size numeric,
  p_entry_digit integer,
  p_entry_epoch bigint
)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  updated_balance numeric;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role is required' using errcode = '42501';
  end if;
  if p_user_id is null
    or p_trade_id is null or length(p_trade_id) < 1 or length(p_trade_id) > 100
    or p_symbol is null
    or p_symbol not in ('R_10', 'R_25', 'R_50', 'R_75', 'R_100', '1HZ10V', '1HZ25V', '1HZ50V', '1HZ75V', '1HZ100V')
    or p_contract_type is null or p_contract_type not in ('CALL', 'PUT')
    or p_barrier is not null
    or p_duration_unit is null or p_duration_unit not in ('s', 'm')
    or p_duration is null or p_duration not between 1 and 60
    or p_stake is null or p_stake < 0.35 or p_stake <> pg_catalog.round(p_stake, 2)
    or p_quoted_payout is null or p_quoted_payout < p_stake
    or p_entry_price is null or p_entry_price not between 1 and 1000000000
    or p_entry_pip_size is null or p_entry_pip_size <= 0 or p_entry_pip_size > 0.01
    or p_entry_digit is null or p_entry_digit not between 0 and 9
    or p_entry_epoch is null then
    raise exception 'Invalid timed simulated trade details' using errcode = '22023';
  end if;

  update public.marketpilot_wallets
  set balance = balance - p_stake,
      updated_at = pg_catalog.now()
  where user_id = p_user_id
    and account_type = 'real'
    and balance >= p_stake
  returning balance into updated_balance;

  if updated_balance is null then
    raise exception 'Insufficient wallet balance' using errcode = 'P0001';
  end if;

  insert into public.marketpilot_practice_trades (
    id, user_id, account_type, symbol, contract_type, barrier, duration, duration_unit,
    stake, quoted_payout, entry_price, entry_pip_size, entry_digit, entry_epoch, outcome_source
  ) values (
    p_trade_id, p_user_id, 'real', p_symbol, p_contract_type, null, p_duration, p_duration_unit,
    p_stake, p_quoted_payout, p_entry_price, p_entry_pip_size, p_entry_digit, p_entry_epoch,
    'local_simulation'
  );

  return updated_balance;
end;
$$;

revoke all on function public.marketpilot_open_real_timed_trade(
  uuid, text, text, text, integer, integer, text, numeric, numeric, numeric, numeric, integer, bigint
) from public, anon, authenticated;
grant execute on function public.marketpilot_open_real_timed_trade(
  uuid, text, text, text, integer, integer, text, numeric, numeric, numeric, numeric, integer, bigint
) to service_role;

commit;
