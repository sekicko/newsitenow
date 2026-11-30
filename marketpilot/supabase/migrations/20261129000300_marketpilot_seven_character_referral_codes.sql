begin;

lock table public.marketpilot_profiles in access exclusive mode;

alter table public.marketpilot_profiles
  drop constraint if exists marketpilot_profiles_referral_code_format;

create or replace function public.marketpilot_generate_referral_code()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_alphabet constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  v_code text;
  v_index integer;
begin
  v_code :=
    pg_catalog.chr((65 + pg_catalog.floor(pg_catalog.random() * 26))::integer) ||
    pg_catalog.chr((48 + pg_catalog.floor(pg_catalog.random() * 10))::integer);
  for v_index in 1..5 loop
    v_code := v_code || pg_catalog.substr(
      v_alphabet,
      (1 + pg_catalog.floor(pg_catalog.random() * 36))::integer,
      1
    );
  end loop;
  return v_code;
end;
$$;

revoke all on function public.marketpilot_generate_referral_code() from public, anon, authenticated;

create temporary table marketpilot_referral_code_replacements (
  user_id uuid primary key,
  referral_code text not null unique
) on commit drop;

do $$
declare
  v_user_id uuid;
  v_code text;
begin
  for v_user_id in
    select profile.id
    from public.marketpilot_profiles as profile
  loop
    loop
      v_code := public.marketpilot_generate_referral_code();
      exit when not exists (
        select 1
        from marketpilot_referral_code_replacements as replacement
        where replacement.referral_code = v_code
      );
    end loop;

    insert into marketpilot_referral_code_replacements (user_id, referral_code)
    values (v_user_id, v_code);
  end loop;
end;
$$;

update public.marketpilot_profiles as profile
set referral_code = replacement.referral_code
from marketpilot_referral_code_replacements as replacement
where replacement.user_id = profile.id;

update public.marketpilot_profiles as referred
set referred_by_code = referrer.referral_code
from public.marketpilot_profiles as referrer
where referred.referred_by_user_id = referrer.id
  and referred.referred_by_code is not null;

alter table public.marketpilot_profiles
  add constraint marketpilot_profiles_referral_code_format
    check (referral_code ~ '^[A-Z][0-9][A-Z0-9]{5}$');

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
    nullif(btrim(new.raw_user_meta_data ->> 'referred_by_code'), '')
  );

  if new.email is null
    or profile_full_name is null
    or profile_display_name is null
    or profile_phone is null
    or profile_terms_accepted_at is null then
    raise exception 'MarketPilot account details are incomplete';
  end if;

  if referral_code_input ~ '^[A-Z][0-9][A-Z0-9]{5}$' then
    select profile.id
    into referrer_id
    from public.marketpilot_profiles as profile
    where profile.referral_code = referral_code_input;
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

notify pgrst, 'reload schema';

commit;
