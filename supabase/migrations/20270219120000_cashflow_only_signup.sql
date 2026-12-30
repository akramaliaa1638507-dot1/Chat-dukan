-- Phase 283: a new merchant who needs only CashFlow. The owner of a brand new shop may turn it into a CashFlow only shop:
-- a 14 day trial of the plan cashflow_trial, and the shop becomes active without the selling set-up.
-- Trial expiry is NOT enforced yet, and the paid plan cashflow_only stays off until the owner sets its price.
insert into public.plans (code, name, limits, trial_days, active, products) values
  ('cashflow_trial', 'CashFlow trial', '{}', 14, false, '{cashflow}')
on conflict (code) do nothing;

create function private.cf_start_only(p_shop uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_shop is distinct from private.current_shop_id()
     or not ('billing.manage' = any (coalesce(private.member_permissions(p_shop, private.current_user_id()), '{}'::text[]))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- A retry is fine; a shop that already has another plan or is already in use is refused.
  if exists (select 1 from public.subscriptions s where s.shop_id = p_shop and s.plan_code = 'cashflow_trial') then
    return;
  end if;
  if exists (select 1 from public.subscriptions s where s.shop_id = p_shop)
     or not exists (select 1 from public.shops s where s.id = p_shop and s.status = 'onboarding') then
    raise exception 'only a new shop can start as CashFlow only' using errcode = 'CD182';
  end if;
  insert into public.subscriptions (shop_id, plan_code, status, current_period_start, current_period_end)
    values (p_shop, 'cashflow_trial', 'trialing', now(), now() + interval '14 days');
  update public.shops set status = 'active' where id = p_shop;
end
$$;
revoke all on function private.cf_start_only(uuid) from public;
grant execute on function private.cf_start_only(uuid) to app_api;
