-- Phase 254: migration 102. One transaction, rolled back.
begin;
insert into auth.users (id, aud, role, email) values
  ('f2540000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'super254@example.test'),
  ('f2540000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'nobody254@example.test')
on conflict do nothing;
select set_config('app.actor_type', 'user', true);
insert into private.admin_users (user_id, role, mfa_enrolled, status) values ('f2540000-0000-4000-8000-000000000001', 'super_admin', true, 'active');
insert into public.shops (id, name, slug, business_country, default_language, default_currency, timezone, status) values
  ('f2540000-0000-4000-8000-000000000002', 'Health Shop', 'health-254', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active');
insert into private.outbox_events (shop_id, idempotency_key, event_type, status, attempts, available_at) values
  ('f2540000-0000-4000-8000-000000000002', 'k254a', 'order.accepted', 'dead', 8, now()),
  ('f2540000-0000-4000-8000-000000000002', 'k254b', 'order.accepted', 'pending', 0, now() - interval '10 minutes');
set local role app_api;
select set_config('app.user_id', 'f2540000-0000-4000-8000-000000000001', true);
do $$ declare v jsonb; begin
  v := private.admin_health();
  if (v->>'dead_jobs')::int < 1 then raise exception 'dead job not counted: %', v; end if;
  if (v->>'job_wait_seconds')::int < 600 then raise exception 'waiting job age is wrong: %', v; end if;
end $$;
select set_config('app.user_id', 'f2540000-0000-4000-8000-000000000003', true);
do $$ begin
  begin
    perform private.admin_health();
    raise exception 'a non admin must be refused';
  exception when sqlstate 'CD070' then null;
  end;
end $$;
rollback;
