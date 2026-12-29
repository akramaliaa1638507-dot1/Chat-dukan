-- Phase 251: migration 99. One transaction, rolled back.
begin;
insert into auth.users (id, aud, role, email) values
  ('f2510000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'super251@example.test'),
  ('f2510000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'sup251@example.test')
on conflict do nothing;
select set_config('app.actor_type', 'user', true);
insert into private.admin_users (user_id, role, mfa_enrolled, status) values
  ('f2510000-0000-4000-8000-000000000001', 'super_admin', true, 'active'),
  ('f2510000-0000-4000-8000-000000000003', 'support', true, 'active');
insert into public.shops (id, name, slug, business_country, default_language, default_currency, timezone, status) values
  ('f2510000-0000-4000-8000-000000000002', 'Job Shop', 'jobs-251', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'suspended');
insert into private.outbox_events (id, shop_id, idempotency_key, event_type, status, attempts) values
  ('f2510000-0000-4000-8000-000000000009', 'f2510000-0000-4000-8000-000000000002', 'k251', 'order.accepted', 'dead', 8);
set local role app_api;
select set_config('app.user_id', 'f2510000-0000-4000-8000-000000000001', true);
do $$ begin
  if not (private.admin_dead_jobs() @> '[{"id": "f2510000-0000-4000-8000-000000000009"}]') then raise exception 'dead job not listed'; end if;
  begin
    perform private.admin_retry_dead_job('outbox', 'f2510000-0000-4000-8000-000000000009', 'test');
    raise exception 'a suspended shop must be refused';
  exception when sqlstate 'CD075' then null;
  end;
end $$;
reset role;
update public.shops set status = 'active' where id = 'f2510000-0000-4000-8000-000000000002';
set local role app_api;
select set_config('app.user_id', 'f2510000-0000-4000-8000-000000000003', true);
do $$ begin
  begin
    perform private.admin_retry_dead_job('outbox', 'f2510000-0000-4000-8000-000000000009', 'test');
    raise exception 'support must not retry';
  exception when sqlstate 'CD070' then null;
  end;
end $$;
select set_config('app.user_id', 'f2510000-0000-4000-8000-000000000001', true);
do $$ begin
  perform private.admin_retry_dead_job('outbox', 'f2510000-0000-4000-8000-000000000009', 'test');
  begin
    perform private.admin_retry_dead_job('outbox', 'f2510000-0000-4000-8000-000000000009', 'test');
    raise exception 'a second retry must find nothing';
  exception when sqlstate 'CD071' then null;
  end;
end $$;
rollback;
