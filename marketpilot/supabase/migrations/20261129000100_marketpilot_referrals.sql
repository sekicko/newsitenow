begin;

alter table public.marketpilot_profiles
  add column referral_code text,
  add column referred_by_user_id uuid references public.marketpilot_profiles (id) on delete set null,
  add column referred_by_code text;

do $$
declare
  v_profile_id uuid;
  v_code text;
begin
  for v_profile_id in
    select profile.id
    from public.marketpilot_profiles as profile
    where profile.referral_code is null
  loop
    loop
      v_code := (100000000 + floor(random() * 900000000))::bigint::text;
      update public.marketpilot_profiles
      set referral_code = v_code
      where id = v_profile_id
        and not exists (
          select 1
          from public.marketpilot_profiles as existing_profile
          where existing_profile.referral_code = v_code
        );
      exit when found;
    end loop;
  end loop;
end;
$$;

alter table public.marketpilot_profiles
  alter column referral_code set not null,
  add constraint marketpilot_profiles_referral_code_format
    check (referral_code ~ '^[0-9]{9}$');

create unique index marketpilot_profiles_referral_code_unique
  on public.marketpilot_profiles (referral_code);
create index marketpilot_profiles_referred_by_user_idx
  on public.marketpilot_profiles (referred_by_user_id);

create table public.marketpilot_referral_earnings (
  deposit_transaction_id uuid primary key
    references public.marketpilot_transactions (id) on delete restrict,
  referrer_user_id uuid not null references auth.users (id) on delete cascade,
  referred_user_id uuid not null references auth.users (id) on delete cascade,
  deposit_amount_usd numeric(18, 2) not null check (deposit_amount_usd > 0),
  commission_usd numeric(18, 2) not null check (commission_usd >= 0),
  created_at timestamptz not null default pg_catalog.now()
);

create index marketpilot_referral_earnings_referrer_idx
  on public.marketpilot_referral_earnings (referrer_user_id, created_at desc);

alter table public.marketpilot_referral_earnings enable row level security;
revoke all on public.marketpilot_referral_earnings from public, anon, authenticated;

create or replace function public.handle_marketpilot_user_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  profile_full_name text;
  profile_display_name text;
  profile_phone text;
  profile_terms_accepted_at timestamptz;
  referral_code_input text;
  referrer_id uuid;
  assigned_referral_code text;
begin
  profile_full_name := nullif(btrim(new.raw_user_meta_data ->> 'full_name'), '');
  profile_display_name := nullif(btrim(new.raw_user_meta_data ->> 'display_name'), '');
  profile_phone := nullif(btrim(new.raw_user_meta_data ->> 'phone_e164'), '');
  profile_terms_accepted_at :=
    nullif(new.raw_user_meta_data ->> 'terms_accepted_at', '')::timestamptz;
  referral_code_input := nullif(btrim(new.raw_user_meta_data ->> 'referred_by_code'), '');

  if new.email is null
    or profile_full_name is null
    or profile_display_name is null
    or profile_phone is null
    or profile_terms_accepted_at is null then
    raise exception 'MarketPilot account details are incomplete';
  end if;

  if referral_code_input ~ '^[0-9]{9}$' then
    select profile.id
    into referrer_id
    from public.marketpilot_profiles as profile
    where profile.referral_code = referral_code_input;
  end if;

  loop
    assigned_referral_code := (100000000 + floor(random() * 900000000))::bigint::text;
    exit when not exists (
      select 1
      from public.marketpilot_profiles as profile
      where profile.referral_code = assigned_referral_code
    );
  end loop;

  insert into public.marketpilot_profiles (
    id,
    full_name,
    display_name,
    email,
    phone_e164,
    terms_accepted_at,
    referral_code,
    referred_by_user_id,
    referred_by_code
  ) values (
    new.id,
    profile_full_name,
    profile_display_name,
    lower(btrim(new.email)),
    profile_phone,
    profile_terms_accepted_at,
    assigned_referral_code,
    referrer_id,
    case when referrer_id is null then null else referral_code_input end
  );

  return new;
end;
$$;

revoke all on function public.handle_marketpilot_user_created() from public, anon, authenticated;

create or replace function public.marketpilot_record_referral_earning()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_referrer_user_id uuid;
begin
  if new.transaction_type <> 'deposit' or new.status <> 'completed' then
    return new;
  end if;

  select profile.referred_by_user_id
  into v_referrer_user_id
  from public.marketpilot_profiles as profile
  where profile.id = new.user_id;

  if v_referrer_user_id is null then
    return new;
  end if;

  insert into public.marketpilot_referral_earnings (
    deposit_transaction_id,
    referrer_user_id,
    referred_user_id,
    deposit_amount_usd,
    commission_usd
  ) values (
    new.id,
    v_referrer_user_id,
    new.user_id,
    new.amount_usd,
    pg_catalog.round(new.amount_usd * 0.07, 2)
  )
  on conflict (deposit_transaction_id) do nothing;

  return new;
end;
$$;

revoke all on function public.marketpilot_record_referral_earning() from public, anon, authenticated;

create trigger marketpilot_record_referral_earning_on_deposit
  after insert or update of status on public.marketpilot_transactions
  for each row
  when (
    new.transaction_type = 'deposit'
    and new.status = 'completed'
  )
  execute function public.marketpilot_record_referral_earning();

create or replace function public.marketpilot_get_referral_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Authentication is required' using errcode = '42501';
  end if;

  return (
    select pg_catalog.jsonb_build_object(
      'referralCode', profile.referral_code,
      'referredByCode', profile.referred_by_code,
      'totalReferrals', (
        select pg_catalog.count(*)
        from public.marketpilot_profiles as referred
        where referred.referred_by_user_id = v_user_id
      ),
      'depositsUsd', coalesce((
        select pg_catalog.sum(earning.deposit_amount_usd)
        from public.marketpilot_referral_earnings as earning
        where earning.referrer_user_id = v_user_id
      ), 0),
      'earningsUsd', coalesce((
        select pg_catalog.sum(earning.commission_usd)
        from public.marketpilot_referral_earnings as earning
        where earning.referrer_user_id = v_user_id
      ), 0)
    )
    from public.marketpilot_profiles as profile
    where profile.id = v_user_id
  );
end;
$$;

revoke all on function public.marketpilot_get_referral_summary() from public, anon;
grant execute on function public.marketpilot_get_referral_summary() to authenticated;

create or replace function public.marketpilot_admin_list_transactions()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.marketpilot_is_admin() then
    raise exception 'Administrator access is required' using errcode = '42501';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', transaction_row.id,
        'username', coalesce(profile.display_name, 'Unknown'),
        'email', coalesce(user_account.email, ''),
        'type', transaction_row.transaction_type,
        'status', transaction_row.status,
        'amountUsd', transaction_row.amount_usd,
        'amountKes', transaction_row.amount_kes,
        'kesPerUsd', transaction_row.kes_per_usd,
        'phone', transaction_row.phone_e164,
        'reference', transaction_row.reference,
        'megapayReceipt', transaction_row.megapay_receipt,
        'adminReceipt', transaction_row.admin_receipt,
        'approved', transaction_row.admin_approved_at is not null,
        'createdAt', transaction_row.created_at,
        'referralCode', profile.referral_code,
        'referredByCode', profile.referred_by_code,
        'referralCommissionUsd', coalesce(earning.commission_usd, 0)
      )
      order by transaction_row.created_at desc
    )
    from public.marketpilot_transactions as transaction_row
    join auth.users as user_account on user_account.id = transaction_row.user_id
    left join public.marketpilot_profiles as profile on profile.id = transaction_row.user_id
    left join public.marketpilot_referral_earnings as earning
      on earning.deposit_transaction_id = transaction_row.id
    where transaction_row.status = 'pending'
       or transaction_row.created_at >= pg_catalog.now() - interval '30 days'
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.marketpilot_admin_list_transactions() from public, anon, authenticated;
grant execute on function public.marketpilot_admin_list_transactions() to authenticated;

notify pgrst, 'reload schema';

commit;
