begin;

create or replace function public.marketpilot_validate_referral_code(p_referral_code text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.marketpilot_profiles as profile
    where profile.referral_code =
      pg_catalog.upper(pg_catalog.btrim(coalesce(p_referral_code, '')))
      and profile.referral_code ~ '^[A-Z][0-9][A-Z0-9]{5}$'
  );
$$;

revoke all on function public.marketpilot_validate_referral_code(text) from public;
grant execute on function public.marketpilot_validate_referral_code(text) to anon, authenticated;

update public.marketpilot_profiles as referred
set
  referred_by_user_id = referrer.id,
  referred_by_code = referrer.referral_code
from auth.users as referred_account
join public.marketpilot_profiles as referrer
  on referrer.referral_code = pg_catalog.upper(
    pg_catalog.btrim(referred_account.raw_user_meta_data ->> 'referred_by_code')
  )
where referred.id = referred_account.id
  and referred.referred_by_user_id is null
  and referred.id <> referrer.id;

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
  referral_code_input := pg_catalog.upper(
    nullif(pg_catalog.btrim(new.raw_user_meta_data ->> 'referred_by_code'), '')
  );

  if new.email is null
    or profile_full_name is null
    or profile_display_name is null
    or profile_phone is null
    or profile_terms_accepted_at is null then
    raise exception 'MarketPilot account details are incomplete';
  end if;

  if referral_code_input is not null then
    if referral_code_input !~ '^[A-Z][0-9][A-Z0-9]{5}$' then
      raise exception 'The referral code is invalid. Ask your inviter for their current referral link.';
    end if;

    select profile.id
    into referrer_id
    from public.marketpilot_profiles as profile
    where profile.referral_code = referral_code_input;

    if referrer_id is null then
      raise exception 'The referral code is no longer valid. Ask your inviter for their current referral link.';
    end if;
  end if;

  loop
    assigned_referral_code := public.marketpilot_generate_referral_code();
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
    pg_catalog.lower(pg_catalog.btrim(new.email)),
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
      'referredUsers', coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'username', recent_referral.display_name,
            'joinedAt', recent_referral.created_at
          )
          order by recent_referral.created_at desc
        )
        from (
          select referred.display_name, referred.created_at
          from public.marketpilot_profiles as referred
          where referred.referred_by_user_id = v_user_id
          order by referred.created_at desc
          limit 100
        ) as recent_referral
      ), '[]'::jsonb),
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

notify pgrst, 'reload schema';

commit;
