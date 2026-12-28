-- Phase 246: the billing functions of migrations 87 to 94, run with a real shop. One transaction, rolled back.
begin;
insert into auth.users (id, aud, role, email) values
  ('f2460000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'fin246@example.test')
on conflict do nothing;
select set_config('app.actor_type', 'user', true);
insert into private.admin_users (user_id, role, mfa_enrolled, status) values ('f2460000-0000-4000-8000-000000000001', 'finance', true, 'active');
insert into public.shops (id, name, slug, business_country, default_language, default_currency, timezone, status) values
  ('f2460000-0000-4000-8000-000000000002', 'Flow Shop', 'bill-flow-246', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active');
set local role app_api;
select set_config('app.user_id', 'f2460000-0000-4000-8000-000000000001', true);
select set_config('app.shop_id', 'f2460000-0000-4000-8000-000000000002', true);

do $$
declare
  v_shop constant uuid := 'f2460000-0000-4000-8000-000000000002';
  v_claim uuid;
begin
  perform private.admin_save_plan('flow_plan', 'Flow', '{"sms": 10}', 0, true, 'test');
  perform private.admin_save_topup_pack('flow_pack', 'voice_minute', 2, 100, true, 'test');
  perform private.admin_set_price('paddle', 'flow_plan', 'pri_flow', 'test');
  if not exists (select 1 from private.admin_list_prices() where price_ref = 'pri_flow') then raise exception 'price missing'; end if;
  if not exists (select 1 from private.billing_offers('paddle') where plan_code = 'flow_plan') then raise exception 'offer missing'; end if;
  perform * from private.admin_list_topup_packs();

  perform private.submit_payment_claim(v_shop, 'flow_plan', 'bank', 'FLOW-PLAN-1', 500);
  select c.id into v_claim from private.admin_list_payment_claims() c where c.reference = 'FLOW-PLAN-1';
  perform private.admin_decide_payment_claim(v_claim, true, 'seen');
  if not exists (select 1 from private.admin_list_shop_plans('Flow Shop') l where l.plan_code = 'flow_plan' and l.status = 'active') then
    raise exception 'the plan was not given';
  end if;

  perform private.submit_topup_claim(v_shop, 'flow_pack', 'bank', 'FLOW-PACK-1', 100);
  select c.id into v_claim from private.admin_list_payment_claims() c where c.reference = 'FLOW-PACK-1';
  perform private.admin_decide_payment_claim(v_claim, true, 'seen');

  insert into public.usage_rollups (shop_id, meter_key, period_start)
    select v_shop, 'sms', date_trunc('milliseconds', s.current_period_start) from public.subscriptions s where s.shop_id = v_shop;
  update public.usage_rollups set quantity = 3 where shop_id = v_shop and meter_key = 'sms';
  perform private.admin_set_limit_override(v_shop, 'sms', 20, false, 'test');
  if not exists (select 1 from private.admin_shop_usage(v_shop) u
                  where u.code = 'flow_plan' and (u.used ->> 'sms')::int = 3 and (u.extra ->> 'voice_minute')::int = 120 and (u.overrides ->> 'sms')::int = 20) then
    raise exception 'usage is wrong';
  end if;
  perform private.admin_set_limit_override(v_shop, 'sms', null, true, 'test');
  perform private.admin_set_subscription(v_shop, 'flow_plan', 'active', now(), now() + interval '30 days', null, 'test');
  if private.apply_billing_event('paddle', 'evt_flow', now(), v_shop, 'sub_flow', 'pri_flow', 'active', now(), now() + interval '30 days', null) <> 'applied' then
    raise exception 'the event was not applied';
  end if;
  begin
    perform private.admin_shop_usage(gen_random_uuid());
    raise exception 'an unknown shop must be refused';
  exception when sqlstate 'CD071' then null;
  end;
end $$;
rollback;
