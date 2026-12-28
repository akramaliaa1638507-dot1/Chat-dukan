-- Phase 230: checks for migration 20270119120000_plans_admin.sql. Run against a LOCAL database after all migrations (or by run-all.sh).
-- One transaction, rolled back. Written without a database: NOT run yet.
begin;
insert into auth.users (id, aud, role, email) values
  ('cccccccc-cccc-4ccc-8ccc-000000000001', 'authenticated', 'authenticated', 'fin230@example.test'),
  ('cccccccc-cccc-4ccc-8ccc-000000000002', 'authenticated', 'authenticated', 'sup230@example.test')
on conflict do nothing;
select set_config('app.actor_type', 'user', true);
insert into private.admin_users (user_id, role, mfa_enrolled, status) values
  ('cccccccc-cccc-4ccc-8ccc-000000000001', 'finance', true, 'active'),
  ('cccccccc-cccc-4ccc-8ccc-000000000002', 'support', true, 'active');
set local role app_api;

select set_config('app.user_id', 'cccccccc-cccc-4ccc-8ccc-000000000001', true);
select private.admin_save_plan('basic_test', 'Basic', '{"sms": 10}', 0, true, 'test');

select set_config('app.user_id', 'cccccccc-cccc-4ccc-8ccc-000000000002', true);
do $$ begin
  if not exists (select 1 from private.admin_list_plans() where code = 'basic_test') then raise exception 'support should read the plan'; end if;
  begin
    perform private.admin_save_plan('basic_test', 'Changed', '{}', 0, true, 'test');
    raise exception 'support must not change a plan';
  exception when sqlstate 'CD070' then null;
  end;
  begin
    insert into public.billing_admin_changes (action, target, details, reason) values ('plan', 'x', '{}', 'x');
    raise exception 'the log must be closed';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;
