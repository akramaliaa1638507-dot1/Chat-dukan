-- Phase 253: migration 101. One transaction, rolled back.
begin;
insert into auth.users (id, aud, role, email) values
  ('f2530000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'super253@example.test'),
  ('f2530000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'nobody253@example.test')
on conflict do nothing;
select set_config('app.actor_type', 'user', true);
insert into private.admin_users (user_id, role, mfa_enrolled, status) values ('f2530000-0000-4000-8000-000000000001', 'super_admin', true, 'active');
set local role app_api;
select set_config('app.user_id', 'f2530000-0000-4000-8000-000000000001', true);
do $$ begin
  if jsonb_typeof(private.admin_ai_runs(false)) <> 'array' or jsonb_typeof(private.admin_ai_runs(true)) <> 'array' then raise exception 'a list is expected'; end if;
end $$;
select set_config('app.user_id', 'f2530000-0000-4000-8000-000000000003', true);
do $$ begin
  begin
    perform private.admin_ai_runs(false);
    raise exception 'a non admin must be refused';
  exception when sqlstate 'CD070' then null;
  end;
end $$;
rollback;
