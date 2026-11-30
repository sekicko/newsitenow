begin;

update public.marketpilot_profiles as referred
set
  referred_by_user_id = referrer.id,
  referred_by_code = referrer.referral_code
from public.marketpilot_profiles as referrer
where referred.referred_by_user_id is null
  and referred.referred_by_code = referrer.referral_code
  and referred.id <> referrer.id;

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
           or referred.referred_by_code = profile.referral_code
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
             or referred.referred_by_code = profile.referral_code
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
