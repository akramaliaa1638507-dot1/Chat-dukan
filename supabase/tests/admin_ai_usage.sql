-- Phase 258: migration 104. One transaction, rolled back.
begin;
insert into auth.users (id, aud, role, email) values
  ('f2580000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'super258@example.test'),
  ('f2580000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'nobody258@example.test')
on conflict do nothing;
select set_config('app.actor_type', 'user', true);
insert into private.admin_users (user_id, role, mfa_enrolled, status) values ('f2580000-0000-4000-8000-000000000001', 'super_admin', true, 'active');
insert into public.shops (id, name, slug, business_country, default_language, default_currency, timezone, status) values
  ('f2580000-0000-4000-8000-000000000002', 'Usage Shop', 'usage-258', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active');
insert into public.ai_runs (correlation_id, shop_id, agent_kind, agent_id, route, status, cost_micro, currency, duration_ms) values
  ('u1', 'f2580000-0000-4000-8000-000000000002', 'customer_chat', gen_random_uuid(), 'r', 'ok', 500, 'USD', 100),
  ('u2', 'f2580000-0000-4000-8000-000000000002', 'customer_chat', gen_random_uuid(), 'r', 'provider_failed', 0, 'USD', 900),
  ('u3', 'f2580000-0000-4000-8000-000000000002', 'customer_chat', gen_random_uuid(), 'r', 'over_budget', 0, null, 0);
set local role app_api;
select set_config('app.user_id', 'f2580000-0000-4000-8000-000000000001', true);
do $$ declare v jsonb; s jsonb; begin
  v := private.admin_ai_usage(1);
  select x into s from jsonb_array_elements(v->'shops') x where x->>'shop_id' = 'f2580000-0000-4000-8000-000000000002';
  if s is null or (s->>'calls')::int <> 3 or (s->>'failed')::int <> 1 or (s->>'refused')::int <> 1 then raise exception 'shop figures are wrong: %', s; end if;
  if s->'costs' <> '[{"currency": "USD", "cost_micro": 500}]'::jsonb then raise exception 'cost is wrong: %', s; end if;
  begin
    perform private.admin_ai_usage(2);
    raise exception 'an unknown window must be refused';
  exception when sqlstate 'CD067' then null;
  end;
end $$;
select set_config('app.user_id', 'f2580000-0000-4000-8000-000000000003', true);
do $$ begin
  begin
    perform private.admin_ai_usage(7);
    raise exception 'a non admin must be refused';
  exception when sqlstate 'CD070' then null;
  end;
end $$;
rollback;
