begin;

alter table public.marketpilot_referral_earnings
  drop constraint if exists marketpilot_referral_earnings_deposit_transaction_id_fkey,
  add constraint marketpilot_referral_earnings_deposit_transaction_id_fkey
    foreign key (deposit_transaction_id)
    references public.marketpilot_transactions (id)
    on delete cascade;

alter table public.marketpilot_deposit_share_entries
  drop constraint if exists marketpilot_deposit_share_entries_deposit_transaction_id_fkey,
  add constraint marketpilot_deposit_share_entries_deposit_transaction_id_fkey
    foreign key (deposit_transaction_id)
    references public.marketpilot_transactions (id)
    on delete cascade;

alter table public.marketpilot_deposit_share_resets
  drop constraint if exists marketpilot_deposit_share_resets_reset_by_fkey,
  add constraint marketpilot_deposit_share_resets_reset_by_fkey
    foreign key (reset_by)
    references auth.users (id)
    on delete cascade;

alter table public.marketpilot_payment_settings
  drop constraint if exists marketpilot_payment_settings_updated_by_fkey,
  add constraint marketpilot_payment_settings_updated_by_fkey
    foreign key (updated_by)
    references auth.users (id)
    on delete set null;

alter table public.marketpilot_transactions
  drop constraint if exists marketpilot_transactions_admin_approved_by_fkey,
  add constraint marketpilot_transactions_admin_approved_by_fkey
    foreign key (admin_approved_by)
    references auth.users (id)
    on delete set null,
  drop constraint if exists marketpilot_transactions_completed_by_fkey,
  add constraint marketpilot_transactions_completed_by_fkey
    foreign key (completed_by)
    references auth.users (id)
    on delete set null;

create or replace function public.marketpilot_admin_validate_user_deletion(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target_email text;
begin
  if not public.marketpilot_is_admin() then
    raise exception 'Administrator access is required' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'Select an account to delete' using errcode = '22023';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'Administrators cannot delete their own account' using errcode = '22023';
  end if;

  select user_account.email
  into v_target_email
  from auth.users as user_account
  where user_account.id = p_user_id;
  if not found then
    raise exception 'The selected account was not found' using errcode = 'P0002';
  end if;

  if exists (
    select 1
    from public.marketpilot_admins as admin
    where admin.user_id = p_user_id
      or (
        v_target_email is not null
        and admin.email = pg_catalog.lower(pg_catalog.btrim(v_target_email))
      )
  ) then
    raise exception 'Administrator accounts cannot be deleted from the user directory' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.marketpilot_admin_validate_user_deletion(uuid) from public, anon, authenticated;
grant execute on function public.marketpilot_admin_validate_user_deletion(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
