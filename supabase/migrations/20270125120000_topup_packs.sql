-- Phase 242, migration 93: top-up packs, bought with a manual payment claim (docs/23). Forward-only.
-- Packs and their prices are entered by platform staff; none is made here. units: the meter's own words (minutes for voice).
create table public.topup_packs (
  code text primary key check (code ~ '^[a-z][a-z0-9_]{1,31}$'),
  meter_key text not null check (meter_key in ('ai_message', 'voice_minute', 'image_analysis', 'template_message', 'sms', 'assistant_run')),
  units integer not null check (units between 1 and 1000000),
  price_pkr integer not null check (price_pkr between 1 and 100000000),
  active boolean not null default true
);
alter table public.topup_packs enable row level security;
revoke all on public.topup_packs from public, anon, authenticated, app_api, app_worker, app_platform_ai;

-- A claim is for a plan OR a pack. The pack's content is copied, so a later change of the pack does not change an open claim.
alter table public.subscription_payment_claims alter column plan_code drop not null;
alter table public.subscription_payment_claims
  add column pack_code text references public.topup_packs (code),
  add column pack_meter text,
  add column pack_units integer check (pack_units > 0),
  add constraint subscription_payment_claims_one_thing check ((plan_code is null) <> (pack_code is null)),
  add constraint subscription_payment_claims_pack_copy check ((pack_code is null) = (pack_meter is null) and (pack_code is null) = (pack_units is null));

alter table public.billing_admin_changes drop constraint billing_admin_changes_action_check;
alter table public.billing_admin_changes add constraint billing_admin_changes_action_check check (action in ('plan', 'subscription', 'override', 'price', 'topup', 'pack'));

create function private.active_topup_packs()
returns table (code text, meter_key text, units integer, price_pkr integer)
language sql security definer stable
set search_path = ''
as $$
  select p.code, p.meter_key, p.units, p.price_pkr from public.topup_packs p where p.active order by p.meter_key, p.units
$$;

create function private.admin_list_topup_packs()
returns table (code text, meter_key text, units integer, price_pkr integer, active boolean)
language plpgsql security definer stable
set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'finance', 'super_admin']);
  return query select p.code, p.meter_key, p.units, p.price_pkr, p.active from public.topup_packs p order by p.code limit 100;
end
$$;

create function private.admin_save_topup_pack(p_code text, p_meter text, p_units integer, p_price integer, p_active boolean, p_reason text)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['finance', 'super_admin']);
  insert into public.topup_packs (code, meter_key, units, price_pkr, active) values (p_code, p_meter, p_units, p_price, p_active)
    on conflict (code) do update set meter_key = excluded.meter_key, units = excluded.units, price_pkr = excluded.price_pkr, active = excluded.active;
  perform private.billing_admin_log('pack', p_code, jsonb_build_object('meter', p_meter, 'units', p_units, 'price_pkr', p_price, 'active', p_active), p_reason);
end
$$;

create function private.submit_topup_claim(p_shop uuid, p_pack text, p_method text, p_reference text, p_amount integer)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_pack public.topup_packs%rowtype;
begin
  if p_shop is distinct from private.current_shop_id() then
    raise exception 'wrong shop' using errcode = 'CD070';
  end if;
  select * into v_pack from public.topup_packs where code = p_pack and active;
  if not found or v_pack.price_pkr <> p_amount then
    raise exception 'this pack cannot be bought for this amount' using errcode = 'CD067';
  end if;
  insert into public.subscription_payment_claims (shop_id, pack_code, pack_meter, pack_units, method, reference, amount_pkr, submitted_by)
    values (p_shop, v_pack.code, v_pack.meter_key, v_pack.units, p_method, p_reference, p_amount, private.current_user_id());
end
$$;

-- The return type gains pack_code, so the function is made again.
drop function private.admin_list_payment_claims();
create function private.admin_list_payment_claims()
returns table (id uuid, shop_id uuid, shop_name text, plan_code text, pack_code text, method text, reference text, amount_pkr integer, status text, note text, submitted_at timestamptz)
language plpgsql security definer stable
set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'finance', 'super_admin']);
  return query
    select c.id, c.shop_id, h.name::text, c.plan_code, c.pack_code, c.method, c.reference, c.amount_pkr, c.status, c.note, c.submitted_at
      from public.subscription_payment_claims c join public.shops h on h.id = c.shop_id
     order by (c.status = 'pending') desc, c.submitted_at desc limit 100;
end
$$;

-- As in migration 91, plus: an approved pack claim adds units and does not touch the subscription.
create or replace function private.admin_decide_payment_claim(p_claim uuid, p_approve boolean, p_note text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_claim public.subscription_payment_claims%rowtype;
  v_sub public.subscriptions%rowtype;
  v_from timestamptz := clock_timestamp();
begin
  perform private.platform_admin_require(array['finance', 'super_admin']);
  select * into v_claim from public.subscription_payment_claims where id = p_claim and status = 'pending' for update;
  if not found then
    raise exception 'no open claim with this id' using errcode = 'CD071';
  end if;
  update public.subscription_payment_claims set status = case when p_approve then 'approved' else 'rejected' end,
    note = btrim(p_note), decided_by = private.current_user_id(), decided_at = clock_timestamp() where id = p_claim;
  if p_approve and v_claim.pack_code is not null then
    perform private.admin_add_topup(v_claim.shop_id, v_claim.pack_meter, v_claim.pack_units, p_note);
  elsif p_approve then
    select * into v_sub from public.subscriptions where shop_id = v_claim.shop_id;
    if found and v_sub.provider_subscription_ref is not null and v_sub.status not in ('canceled', 'expired') then
      raise exception 'an online subscription is running' using errcode = 'CD067';
    end if;
    if found and v_sub.plan_code = v_claim.plan_code and v_sub.status = 'active' and v_sub.current_period_end > v_from then
      v_from := v_sub.current_period_end;
    end if;
    insert into public.subscriptions (shop_id, plan_code, status, current_period_start, current_period_end)
      values (v_claim.shop_id, v_claim.plan_code, 'active', clock_timestamp(), v_from + interval '30 days')
      on conflict (shop_id) do update set plan_code = excluded.plan_code, status = 'active', current_period_start = excluded.current_period_start,
        current_period_end = excluded.current_period_end, grace_until = null, provider = null, provider_subscription_ref = null,
        provider_event_at = null, version = public.subscriptions.version + 1;
  end if;
  perform private.billing_admin_log('subscription', v_claim.shop_id::text,
    jsonb_build_object('claim', p_claim, 'approved', p_approve, 'plan_code', v_claim.plan_code, 'pack_code', v_claim.pack_code), p_note);
end
$$;

revoke all on function private.active_topup_packs() from public;
revoke all on function private.admin_list_topup_packs() from public;
revoke all on function private.admin_save_topup_pack(text, text, integer, integer, boolean, text) from public;
revoke all on function private.submit_topup_claim(uuid, text, text, text, integer) from public;
revoke all on function private.admin_list_payment_claims() from public;
grant execute on function private.active_topup_packs() to app_api;
grant execute on function private.admin_list_topup_packs() to app_api;
grant execute on function private.admin_save_topup_pack(text, text, integer, integer, boolean, text) to app_api;
grant execute on function private.submit_topup_claim(uuid, text, text, text, integer) to app_api;
grant execute on function private.admin_list_payment_claims() to app_api;
