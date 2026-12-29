-- Phase 270: migration 109. One transaction, rolled back.
begin;
insert into auth.users (id, aud, role, email) values
  ('f2700000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'super270@example.test'),
  ('f2700000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'nobody270@example.test')
on conflict do nothing;
select set_config('app.actor_type', 'user', true);
insert into private.admin_users (user_id, role, mfa_enrolled, status) values ('f2700000-0000-4000-8000-000000000001', 'super_admin', true, 'active');
set local role app_api;
select set_config('app.user_id', 'f2700000-0000-4000-8000-000000000001', true);
do $$ begin
  perform private.admin_ai_set_platform_agent(true, 'start');
  if private.admin_ai_platform_agent() <> 'active' then raise exception 'the agent was not switched on'; end if;
  perform private.admin_ai_set_platform_agent(false, 'stop');
  if private.admin_ai_platform_agent() <> 'disabled' then raise exception 'the agent was not switched off'; end if;
  begin
    perform private.admin_ai_set_platform_agent(true, ' ');
    raise exception 'a reason is needed';
  exception when sqlstate 'CD067' then null;
  end;
end $$;
select set_config('app.user_id', 'f2700000-0000-4000-8000-000000000003', true);
do $$ begin
  begin
    perform private.admin_ai_set_platform_agent(true, 'x');
    raise exception 'a non admin must be refused';
  exception when sqlstate 'CD070' then null;
  end;
end $$;
rollback;
