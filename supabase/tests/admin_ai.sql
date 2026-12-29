-- Phases 247 and 248: migrations 95 and 96. One transaction, rolled back.
begin;
insert into auth.users (id, aud, role, email) values
  ('f2470000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'super247@example.test'),
  ('f2470000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'sup247@example.test')
on conflict do nothing;
select set_config('app.actor_type', 'user', true);
insert into private.admin_users (user_id, role, mfa_enrolled, status) values
  ('f2470000-0000-4000-8000-000000000001', 'super_admin', true, 'active'),
  ('f2470000-0000-4000-8000-000000000003', 'support', true, 'active');
insert into public.shops (id, name, slug, business_country, default_language, default_currency, timezone, status) values
  ('f2470000-0000-4000-8000-000000000002', 'Ai Shop', 'ai-admin-247', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active');
set local role app_api;
select set_config('app.user_id', 'f2470000-0000-4000-8000-000000000001', true);
select set_config('app.shop_id', 'f2470000-0000-4000-8000-000000000002', true);

do $$
declare v_shop constant uuid := 'f2470000-0000-4000-8000-000000000002';
begin
  if private.ai_is_blocked(v_shop, 'customer_chat', null) then raise exception 'must start unblocked'; end if;
  perform private.admin_ai_set_hold(v_shop, true, 'test');
  if not private.ai_is_blocked(v_shop, 'customer_chat', null) then raise exception 'hold must block'; end if;
  perform private.admin_ai_set_hold(v_shop, false, 'test');
  perform private.admin_ai_set_switch('all_shops', true, 'test');
  if not private.ai_is_blocked(v_shop, 'customer_chat', null) then raise exception 'switch must block'; end if;
  perform private.admin_ai_set_switch('all_shops', false, 'test');
  if private.ai_is_blocked(v_shop, 'customer_chat', null) then raise exception 'release failed'; end if;
  perform private.admin_ai_set_budget(v_shop, 'customer_chat', 'day', 100, 10, 5, 'test');
  if jsonb_array_length(private.admin_ai_shop(v_shop) -> 'budgets') <> 1 then raise exception 'budget missing'; end if;
  update public.ai_budgets set limit_micros = 50 where shop_id = v_shop;
  update public.ai_budgets set limit_micros = 100 where shop_id = v_shop;
  begin
    update public.ai_budgets set limit_micros = 101 where shop_id = v_shop;
    raise exception 'owner must not pass the staff limit';
  exception when sqlstate 'CD073' then null;
  end;
  perform private.admin_ai_release_budget(v_shop, 'customer_chat', 'day', 'test');
  update public.ai_budgets set limit_micros = 101 where shop_id = v_shop;
  if private.ai_stopped_by_staff(v_shop) then raise exception 'not stopped yet'; end if;
  perform private.admin_ai_set_hold(v_shop, true, 'test');
  if not private.ai_stopped_by_staff(v_shop) then raise exception 'owner must see the hold'; end if;
  perform private.admin_ai_set_hold(v_shop, false, 'test');
end $$;

do $$ begin
  perform private.admin_ai_set_company_budget('day', 500, 50, 5, 'test');
  perform private.admin_ai_set_company_budget('day', 400, 40, 5, 'test');
  if not (private.admin_ai_company_budget() @> '[{"period": "day", "limit_micros": 400}]') then raise exception 'company budget not saved'; end if;
end $$;

select set_config('app.user_id', 'f2470000-0000-4000-8000-000000000003', true);
do $$ begin
  perform private.admin_ai_company_budget();
  begin
    perform private.admin_ai_set_company_budget('day', 1, 1, 1, 'test');
    raise exception 'support must not set the company budget';
  exception when sqlstate 'CD070' then null;
  end;
  perform private.admin_ai_switches();
  begin
    perform private.admin_ai_set_switch('everything', true, 'test');
    raise exception 'support must not stop AI';
  exception when sqlstate 'CD070' then null;
  end;
  begin
    perform 1 from public.ai_staff_holds;
    raise exception 'the holds table must be closed';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;
