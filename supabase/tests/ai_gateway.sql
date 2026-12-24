-- Phase 24B: checks for the AI gateway tables and the three definer functions (ai_get_route, ai_get_price, ai_budget_check).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/ai_gateway.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run.
-- SQLSTATE codes: 42501 permission or row security, 23514 check, 23503 foreign key.

begin;

create function pg_temp.expect_error(p_sql text, p_state text) returns void
language plpgsql as $$
begin
  execute p_sql;
  raise exception 'expected SQLSTATE % but the statement succeeded: %', p_state, p_sql;
exception when others then
  if sqlstate <> p_state then
    raise exception 'expected SQLSTATE % but got % (%) for: %', p_state, sqlstate, sqlerrm, p_sql;
  end if;
end $$;

-- Two users, two shops (currency PKR) ------------------------------------------------------------------------
insert into auth.users (id, aud, role, email)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b@example.test');
insert into public.profiles (user_id) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test24b', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test24b', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- 1. Providers are seeded, models and routes are NOT (the owner chooses them) ----------------------------------
do $$
begin
  if (select count(*) from public.ai_providers) <> 3 then raise exception 'three providers must be seeded'; end if;
  if exists (select 1 from public.ai_models) or exists (select 1 from public.ai_routes) then raise exception 'no model or route may be seeded'; end if;
end $$;

-- 2. Routes and prices (test rows, as the migration role) -------------------------------------------------------
insert into public.ai_models (provider_key, model, supports_vision, input_per_million_micro, output_per_million_micro, currency) values
  ('openai', 't-main', true, 1000000, 2000000, 'USD'),
  ('anthropic', 't-backup', false, 500000, 1000000, 'USD'),
  ('gemini', 't-off', false, 1, 1, 'USD');
update public.ai_models set active = false where model = 't-off';
insert into public.ai_routes (name, primary_provider, primary_model, fallback_provider, fallback_model, allowed_kinds, needs_vision) values
  ('t_text', 'openai', 't-main', 'anthropic', 't-backup', array['customer_chat'], false),
  ('t_vision', 'openai', 't-main', 'anthropic', 't-backup', array['customer_chat'], true),
  ('t_deadfb', 'openai', 't-main', 'gemini', 't-off', array['customer_chat'], false);

select pg_temp.expect_error($q$insert into public.ai_routes (name, primary_provider, primary_model, fallback_provider) values ('t_half', 'openai', 't-main', 'anthropic')$q$, '23514');
select pg_temp.expect_error($q$insert into public.ai_routes (name, primary_provider, primary_model) values ('t_nomodel', 'openai', 'nope')$q$, '23503');
select pg_temp.expect_error($q$insert into public.ai_routes (name, primary_provider, primary_model, allowed_kinds) values ('t_badkind', 'openai', 't-main', array['hacker'])$q$, '23514');
select pg_temp.expect_error($q$insert into public.ai_routes (name, primary_provider, primary_model) values ('Bad Name', 'openai', 't-main')$q$, '23514');

do $$
declare r jsonb;
begin
  if private.ai_get_route('nope') is not null then raise exception 'unknown route must be null'; end if;
  r := private.ai_get_route('t_text');
  if r->'primary'->>'model' <> 't-main' or r->'fallback'->>'model' <> 't-backup' or (r->>'needs_vision')::boolean then raise exception 'bad route answer %', r; end if;
  if r->'allowed_kinds' <> '["customer_chat"]'::jsonb then raise exception 'allowed kinds wrong: %', r; end if;
  -- a vision route whose fallback cannot see: the route stays, the fallback goes
  r := private.ai_get_route('t_vision');
  if r is null or r->'fallback' <> 'null'::jsonb then raise exception 'vision route must drop a blind fallback: %', r; end if;
  -- a fallback that is inactive is dropped, the route stays
  r := private.ai_get_route('t_deadfb');
  if r is null or r->'fallback' <> 'null'::jsonb then raise exception 'inactive fallback must be dropped: %', r; end if;
  -- an inactive route, a disabled provider or an inactive primary model: no route
  update public.ai_routes set active = false where name = 't_text';
  if private.ai_get_route('t_text') is not null then raise exception 'inactive route must be null'; end if;
  update public.ai_routes set active = true where name = 't_text';
  update public.ai_providers set enabled = false where key = 'openai';
  if private.ai_get_route('t_text') is not null then raise exception 'disabled provider must give no route'; end if;
  if private.ai_get_price('openai', 't-main') is not null then raise exception 'disabled provider must give no price'; end if;
  update public.ai_providers set enabled = true where key = 'openai';
  -- prices
  r := private.ai_get_price('openai', 't-main');
  if (r->>'input_per_million_micro')::bigint <> 1000000 or r->>'currency' <> 'USD' then raise exception 'bad price %', r; end if;
  if private.ai_get_price('gemini', 't-off') is not null then raise exception 'inactive model must have no price'; end if;
  if private.ai_get_price('openai', 'nope') is not null then raise exception 'unknown model must have no price'; end if;
end $$;

-- 3. Who may call the functions and read the tables --------------------------------------------------------------
set local role app_api;
select pg_temp.expect_error($q$select private.ai_get_route('t_text')$q$, '42501');
select pg_temp.expect_error($q$select private.ai_get_price('openai', 't-main')$q$, '42501');
select pg_temp.expect_error($q$select private.ai_budget_check(current_setting('test.shop_a')::uuid, 'customer_chat')$q$, '42501');
select pg_temp.expect_error($q$select count(*) from public.ai_routes$q$, '42501');
select pg_temp.expect_error($q$select count(*) from public.ai_models$q$, '42501');
reset role;
set local role app_worker;
select pg_temp.expect_error($q$select count(*) from public.ai_routes$q$, '42501');
select pg_temp.expect_error($q$update public.ai_models set input_per_million_micro = 0$q$, '42501');
do $$ begin
  if private.ai_get_route('t_text') is null then raise exception 'the worker must be able to read a route through the function'; end if;
end $$;
reset role;

-- 4. Budget: none means refused; used up means refused; the other shop and other kinds do not count ---------------
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.actor_type', 'system', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
do $$
declare r jsonb;
begin
  r := private.ai_budget_check(current_setting('test.shop_a')::uuid, 'customer_chat');
  if (r->>'allowed')::boolean then raise exception 'no budget row must mean refused: %', r; end if;
  -- another shop than the transaction's shop: refused, even with a valid id
  r := private.ai_budget_check(current_setting('test.shop_b')::uuid, 'customer_chat');
  if (r->>'allowed')::boolean or r->>'currency' is not null then raise exception 'foreign shop must be refused: %', r; end if;
end $$;
reset role;

-- a human sets two budgets for shop A (day 1000, month 5000), as the API would
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
insert into public.ai_budgets (scope_type, shop_id, agent_kind, period, limit_micros, max_run_micros, max_steps) values
  ('shop', current_setting('test.shop_a')::uuid, 'customer_chat', 'day', 1000, 100, 8),
  ('shop', current_setting('test.shop_a')::uuid, 'customer_chat', 'month', 5000, 100, 8);
reset role;

set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.actor_type', 'system', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
do $$
declare r jsonb;
begin
  r := private.ai_budget_check(current_setting('test.shop_a')::uuid, 'customer_chat');
  if not (r->>'allowed')::boolean or r->>'currency' <> 'PKR' then raise exception 'budget with room must be allowed in the shop currency: %', r; end if;
  -- no budget for another agent kind: refused
  r := private.ai_budget_check(current_setting('test.shop_a')::uuid, 'merchant_assistant');
  if (r->>'allowed')::boolean then raise exception 'a kind without a budget must be refused: %', r; end if;
end $$;

-- 5. ai_runs: the worker appends rows of its own shop; no update, no delete, no other shop -----------------------------
insert into public.ai_runs (correlation_id, shop_id, agent_kind, agent_id, route, status, provider, model, route_used, attempts, input_tokens, output_tokens, cost_micro, currency, duration_ms)
values ('c1', current_setting('test.shop_a')::uuid, 'customer_chat', gen_random_uuid(), 't_text', 'ok', 'openai', 't-main', 'primary', 1, 100, 50, 600, 'PKR', 120);
select pg_temp.expect_error($q$insert into public.ai_runs (correlation_id, shop_id, agent_kind, agent_id, route, status) values ('c2', current_setting('test.shop_b')::uuid, 'customer_chat', gen_random_uuid(), 'r', 'blocked')$q$, '42501');
select pg_temp.expect_error($q$insert into public.ai_runs (correlation_id, shop_id, agent_kind, agent_id, route, status) values ('c3', current_setting('test.shop_a')::uuid, 'customer_chat', gen_random_uuid(), 'r', 'weird')$q$, '23514');
select pg_temp.expect_error($q$insert into public.ai_runs (correlation_id, shop_id, agent_kind, agent_id, route, status, cost_micro) values ('c4', current_setting('test.shop_a')::uuid, 'customer_chat', gen_random_uuid(), 'r', 'ok', -1)$q$, '23514');
select pg_temp.expect_error($q$insert into public.ai_runs (correlation_id, shop_id, agent_kind, agent_id, route, status, error_reason) values ('c5', current_setting('test.shop_a')::uuid, 'customer_chat', gen_random_uuid(), 'r', 'provider_failed', repeat('x', 65))$q$, '23514');
select pg_temp.expect_error($q$update public.ai_runs set cost_micro = 0$q$, '42501');
select pg_temp.expect_error($q$delete from public.ai_runs$q$, '42501');
do $$
declare r jsonb;
begin
  -- 600 of 1000 used today: still allowed; a second run of 600 uses the day up
  if not (private.ai_budget_check(current_setting('test.shop_a')::uuid, 'customer_chat')->>'allowed')::boolean then raise exception 'must still be allowed at 600 of 1000'; end if;
  insert into public.ai_runs (correlation_id, shop_id, agent_kind, agent_id, route, status, cost_micro, currency)
  values ('c6', current_setting('test.shop_a')::uuid, 'customer_chat', gen_random_uuid(), 't_text', 'ok', 600, 'PKR');
  r := private.ai_budget_check(current_setting('test.shop_a')::uuid, 'customer_chat');
  if (r->>'allowed')::boolean then raise exception 'must be refused at 1200 of 1000: %', r; end if;
  -- a run of another agent kind does not count against customer_chat
  if (select count(*) from public.ai_runs where shop_id <> current_setting('test.shop_a')::uuid) <> 0 then raise exception 'another shop visible'; end if;
end $$;
reset role;

-- shop B sees nothing of shop A
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$ begin
  if (select count(*) from public.ai_runs) <> 0 then raise exception 'shop B must not see runs of shop A'; end if;
  if (private.ai_budget_check(current_setting('test.shop_b')::uuid, 'customer_chat')->>'allowed')::boolean then raise exception 'shop B has no budget: refused'; end if;
end $$;
reset role;

rollback;
