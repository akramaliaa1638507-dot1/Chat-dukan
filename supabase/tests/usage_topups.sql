-- Phase 241: checks for migration 20270124120000_usage_topups.sql. One transaction, rolled back.
begin;
insert into auth.users (id, aud, role, email) values
  ('dddddddd-dddd-4ddd-8ddd-000000000001', 'authenticated', 'authenticated', 'fin241@example.test'),
  ('dddddddd-dddd-4ddd-8ddd-000000000002', 'authenticated', 'authenticated', 'sup241@example.test')
on conflict do nothing;
select set_config('app.actor_type', 'user', true);
insert into private.admin_users (user_id, role, mfa_enrolled, status) values
  ('dddddddd-dddd-4ddd-8ddd-000000000001', 'finance', true, 'active'),
  ('dddddddd-dddd-4ddd-8ddd-000000000002', 'support', true, 'active');
set local role app_api;

select set_config('app.user_id', 'dddddddd-dddd-4ddd-8ddd-000000000002', true);
do $$ begin
  begin
    perform private.admin_add_topup(gen_random_uuid(), 'sms', 5, 'test');
    raise exception 'support must not add units';
  exception when sqlstate 'CD070' then null;
  end;
end $$;

select set_config('app.user_id', 'dddddddd-dddd-4ddd-8ddd-000000000001', true);
do $$ begin
  begin
    perform private.admin_add_topup(gen_random_uuid(), 'sms', 5, 'test');
    raise exception 'an unknown shop must be refused';
  exception when sqlstate 'CD071' then null;
  end;
  begin
    insert into public.usage_topups (shop_id, meter_key, balance) values (gen_random_uuid(), 'sms', 5);
    raise exception 'the backend must not create a balance';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;
