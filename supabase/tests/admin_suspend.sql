-- Phase 250: migration 98. One transaction, rolled back.
begin;
insert into auth.users (id, aud, role, email) values
  ('f2500000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'super250@example.test'),
  ('f2500000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'sup250@example.test')
on conflict do nothing;
select set_config('app.actor_type', 'user', true);
insert into private.admin_users (user_id, role, mfa_enrolled, status) values
  ('f2500000-0000-4000-8000-000000000001', 'super_admin', true, 'active'),
  ('f2500000-0000-4000-8000-000000000003', 'support', true, 'active');
insert into public.shops (id, name, slug, business_country, default_language, default_currency, timezone, status) values
  ('f2500000-0000-4000-8000-000000000002', 'Stop Shop', 'suspend-250', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'onboarding'),
  ('f2500000-0000-4000-8000-000000000004', 'Gone Shop', 'closed-250', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'closed');
set local role app_api;
select set_config('app.user_id', 'f2500000-0000-4000-8000-000000000001', true);

do $$
declare v_shop constant uuid := 'f2500000-0000-4000-8000-000000000002';
begin
  perform private.admin_set_shop_suspended(v_shop, true, 'test');
  perform private.admin_set_shop_suspended(v_shop, true, 'again');
  if private.admin_shop_state(v_shop) ->> 'status' <> 'suspended' then raise exception 'not suspended'; end if;
  perform private.admin_set_shop_suspended(v_shop, false, 'test');
  if private.admin_shop_state(v_shop) ->> 'status' <> 'onboarding' then raise exception 'old status not restored'; end if;
  begin
    perform private.admin_set_shop_suspended('f2500000-0000-4000-8000-000000000004', true, 'test');
    raise exception 'a closed shop must be refused';
  exception when sqlstate 'CD074' then null;
  end;
end $$;

select set_config('app.user_id', 'f2500000-0000-4000-8000-000000000003', true);
do $$ begin
  perform private.admin_shop_state('f2500000-0000-4000-8000-000000000002');
  begin
    perform private.admin_set_shop_suspended('f2500000-0000-4000-8000-000000000002', true, 'test');
    raise exception 'support must not suspend';
  exception when sqlstate 'CD070' then null;
  end;
end $$;
rollback;
