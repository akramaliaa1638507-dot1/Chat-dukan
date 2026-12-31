-- Phase 286: after the CashFlow only trial ends, the books stay readable and nothing new can be recorded by a person or a key.
-- Money that really arrives (payment and refund triggers) is still booked. Buying a plan moves the subscription off cashflow_trial.
create function private.cf_trial_over(p_shop uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.subscriptions s where s.shop_id = p_shop and s.plan_code = 'cashflow_trial' and s.current_period_end <= now())
$$;
revoke all on function private.cf_trial_over(uuid) from public;

create or replace function private.cf_may(p_shop uuid, p_permission text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_shop = private.current_shop_id() and private.shop_has_product(p_shop, 'cashflow')
    and p_permission = any (coalesce(private.member_permissions(p_shop, private.current_user_id()), '{}'::text[]))
    and (p_permission = 'cashflow.read' or not private.cf_trial_over(p_shop))
$$;

create or replace function private.cf_api_shop(p_hash text, p_write boolean) returns uuid
language plpgsql security definer stable set search_path = ''
as $$
declare v_shop uuid; v_write boolean;
begin
  select k.shop_id, k.can_write into v_shop, v_write from public.cf_api_keys k where k.key_hash = p_hash and k.revoked_at is null;
  if v_shop is null then
    raise exception 'unknown key' using errcode = 'CD183';
  end if;
  if not private.shop_has_product(v_shop, 'cashflow') or (p_write and (not v_write or private.cf_trial_over(v_shop))) then
    raise exception 'key not allowed' using errcode = 'CD184';
  end if;
  return v_shop;
end
$$;
