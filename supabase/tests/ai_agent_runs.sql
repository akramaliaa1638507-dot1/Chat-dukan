-- Phase 33A-1: checks for migration 20261122150000_ai_agent_runs.sql (ai_agent_runs, ai_tool_calls, their guards and rights).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/ai_agent_runs.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run
-- (SQLSTATE codes: 42501 permission or row security, 23514 check, 23505 unique, CD020 not the backend (user actor), CD021 identity change,
--  CD022 does not match its agent or run, CD023 agent not active, CD024 a run must start empty, CD025 run already finished, CD026 counters or numbering).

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

-- Two users, two shops -------------------------------------------------------------------------------------------
insert into auth.users (id, aud, role, email)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b@example.test');
insert into public.profiles (user_id) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test33a', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test33a', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- Agents (as the owner role, acting as a human): A active, A paused, B active ---------------------------------------
select set_config('app.actor_type', 'user', true);
insert into public.ai_agents (scope_type, shop_id, kind, status) values
  ('shop', current_setting('test.shop_a')::uuid, 'customer_chat', 'active'),
  ('shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'paused'),
  ('shop', current_setting('test.shop_b')::uuid, 'customer_chat', 'active');
select set_config('test.agent_a', (select id::text from public.ai_agents where shop_id = current_setting('test.shop_a')::uuid and kind = 'customer_chat'), true);
select set_config('test.agent_a_paused', (select id::text from public.ai_agents where shop_id = current_setting('test.shop_a')::uuid and kind = 'merchant_assistant'), true);
select set_config('test.agent_b', (select id::text from public.ai_agents where shop_id = current_setting('test.shop_b')::uuid and kind = 'customer_chat'), true);

-- 1. Catalog: the tables, no delete anywhere, no update on tool calls, updates on runs only on the counter columns -------
do $$
begin
  if has_table_privilege('app_worker', 'public.ai_agent_runs', 'DELETE') or has_table_privilege('app_api', 'public.ai_agent_runs', 'DELETE') then raise exception 'nobody may delete runs'; end if;
  if has_table_privilege('app_worker', 'public.ai_tool_calls', 'UPDATE') or has_table_privilege('app_worker', 'public.ai_tool_calls', 'DELETE') then raise exception 'tool calls are append only'; end if;
  if has_table_privilege('app_api', 'public.ai_agent_runs', 'INSERT') or has_table_privilege('app_api', 'public.ai_tool_calls', 'INSERT') then raise exception 'the API must not write runs or tool calls'; end if;
  if not has_column_privilege('app_worker', 'public.ai_agent_runs', 'steps', 'UPDATE') then raise exception 'the worker must update the counters'; end if;
  if has_column_privilege('app_worker', 'public.ai_agent_runs', 'agent_id', 'UPDATE') or has_column_privilege('app_worker', 'public.ai_agent_runs', 'shop_id', 'UPDATE') then raise exception 'the worker must not change who a run belongs to'; end if;
  if has_table_privilege('anon', 'public.ai_agent_runs', 'SELECT') or has_table_privilege('authenticated', 'public.ai_tool_calls', 'SELECT') or has_table_privilege('app_platform_ai', 'public.ai_agent_runs', 'SELECT') then raise exception 'no client or platform AI access'; end if;
end $$;

-- 2. Starting a run (as the worker of shop A) -------------------------------------------------------------------------
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.actor_type', 'system', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);

insert into public.ai_agent_runs (agent_id, scope_type, shop_id, agent_kind, trigger_type, trigger_ref, thread_key)
values (current_setting('test.agent_a')::uuid, 'shop', current_setting('test.shop_a')::uuid, 'customer_chat', 'customer_message', 'm1', 'conv:1');

select pg_temp.expect_error(format($q$insert into public.ai_agent_runs (agent_id, scope_type, shop_id, agent_kind, trigger_type, trigger_ref) values (%L, 'shop', %L, 'customer_chat', 'customer_message', 'm1')$q$, current_setting('test.agent_a'), current_setting('test.shop_a')), '23505');
select pg_temp.expect_error(format($q$insert into public.ai_agent_runs (agent_id, scope_type, shop_id, agent_kind, trigger_type, trigger_ref, thread_key) values (%L, 'shop', %L, 'customer_chat', 'customer_message', 'm2', 'conv:1')$q$, current_setting('test.agent_a'), current_setting('test.shop_a')), '23505');
select pg_temp.expect_error(format($q$insert into public.ai_agent_runs (agent_id, scope_type, shop_id, agent_kind, trigger_type) values (%L, 'shop', %L, 'merchant_assistant', 'manual')$q$, current_setting('test.agent_a_paused'), current_setting('test.shop_a')), 'CD023');
select pg_temp.expect_error(format($q$insert into public.ai_agent_runs (agent_id, scope_type, shop_id, agent_kind, trigger_type) values (%L, 'shop', %L, 'customer_chat', 'manual')$q$, current_setting('test.agent_b'), current_setting('test.shop_a')), 'CD022');
select pg_temp.expect_error(format($q$insert into public.ai_agent_runs (agent_id, scope_type, shop_id, agent_kind, trigger_type) values (%L, 'shop', %L, 'merchant_assistant', 'manual')$q$, current_setting('test.agent_a'), current_setting('test.shop_a')), 'CD022');
select pg_temp.expect_error(format($q$insert into public.ai_agent_runs (agent_id, scope_type, shop_id, agent_kind, trigger_type, steps) values (%L, 'shop', %L, 'customer_chat', 'manual', 1)$q$, current_setting('test.agent_a'), current_setting('test.shop_a')), 'CD024');
select pg_temp.expect_error(format($q$insert into public.ai_agent_runs (agent_id, scope_type, shop_id, agent_kind, trigger_type, attempts) values (%L, 'shop', %L, 'customer_chat', 'manual', 1)$q$, current_setting('test.agent_a'), current_setting('test.shop_a')), 'CD024');
select pg_temp.expect_error(format($q$insert into public.ai_agent_runs (agent_id, scope_type, shop_id, agent_kind, trigger_type) values (%L, 'shop', %L, 'customer_chat', 'by_hand')$q$, current_setting('test.agent_a'), current_setting('test.shop_a')), '23514');
select set_config('test.run_a', (select id::text from public.ai_agent_runs where trigger_ref = 'm1'), true);

-- 3. Tool calls: next number only, one idempotency key once, checks, append only -----------------------------------------
select pg_temp.expect_error(format($q$insert into public.ai_tool_calls (run_id, seq, agent_id, scope_type, shop_id, tool_key, risk_class, input_hash, outcome, idempotency_key) values (%L, 2, %L, 'shop', %L, 'catalog.search', 'read', %L, 'executed', 'k2')$q$, current_setting('test.run_a'), current_setting('test.agent_a'), current_setting('test.shop_a'), repeat('a', 64)), 'CD026');
insert into public.ai_tool_calls (run_id, seq, agent_id, scope_type, shop_id, tool_key, risk_class, input_hash, outcome, idempotency_key)
values (current_setting('test.run_a')::uuid, 1, current_setting('test.agent_a')::uuid, 'shop', current_setting('test.shop_a')::uuid, 'catalog.search', 'read', repeat('a', 64), 'executed', 'k1');
select pg_temp.expect_error(format($q$insert into public.ai_tool_calls (run_id, seq, agent_id, scope_type, shop_id, tool_key, risk_class, input_hash, outcome, idempotency_key) values (%L, 2, %L, 'shop', %L, 'catalog.search', 'read', %L, 'executed', 'k1')$q$, current_setting('test.run_a'), current_setting('test.agent_a'), current_setting('test.shop_a'), repeat('a', 64)), '23505');
select pg_temp.expect_error(format($q$insert into public.ai_tool_calls (run_id, seq, agent_id, scope_type, shop_id, tool_key, risk_class, input_hash, outcome, idempotency_key) values (%L, 2, %L, 'shop', %L, 'catalog.search', 'read', 'not-a-hash', 'executed', 'k2')$q$, current_setting('test.run_a'), current_setting('test.agent_a'), current_setting('test.shop_a')), '23514');
select pg_temp.expect_error(format($q$insert into public.ai_tool_calls (run_id, seq, agent_id, scope_type, shop_id, tool_key, risk_class, input_hash, outcome, idempotency_key) values (%L, 2, %L, 'shop', %L, 'catalog.search', 'read', %L, 'refused', 'k2')$q$, current_setting('test.run_a'), current_setting('test.agent_a'), current_setting('test.shop_a'), repeat('a', 64)), '23514');
select pg_temp.expect_error(format($q$insert into public.ai_tool_calls (run_id, seq, agent_id, scope_type, shop_id, tool_key, risk_class, input_hash, outcome, idempotency_key) values (%L, 2, %L, 'shop', %L, 'catalog.search', 'forbidden', %L, 'executed', 'k2')$q$, current_setting('test.run_a'), current_setting('test.agent_a'), current_setting('test.shop_a'), repeat('a', 64)), '23514');
select pg_temp.expect_error(format($q$insert into public.ai_tool_calls (run_id, seq, agent_id, scope_type, shop_id, tool_key, risk_class, input_hash, outcome, idempotency_key) values (%L, 2, %L, 'shop', %L, 'catalog.search', 'read', %L, 'executed', 'k2')$q$, current_setting('test.run_a'), current_setting('test.agent_b'), current_setting('test.shop_a'), repeat('a', 64)), 'CD022');
insert into public.ai_tool_calls (run_id, seq, agent_id, scope_type, shop_id, tool_key, risk_class, input_hash, outcome, refusal_reason, idempotency_key)
values (current_setting('test.run_a')::uuid, 2, current_setting('test.agent_a')::uuid, 'shop', current_setting('test.shop_a')::uuid, 'orders.refund', 'sensitive', repeat('b', 64), 'refused', 'no_grant', 'k2');
select pg_temp.expect_error(format($q$insert into public.ai_tool_calls (run_id, seq, agent_id, scope_type, shop_id, tool_key, risk_class, input_hash, outcome, refusal_reason, idempotency_key) values (%L, 3, %L, 'shop', %L, 'catalog.search', 'read', %L, 'executed', 'oops', 'k3')$q$, current_setting('test.run_a'), current_setting('test.agent_a'), current_setting('test.shop_a'), repeat('a', 64)), '23514');
select pg_temp.expect_error(format($q$insert into public.ai_tool_calls (run_id, seq, agent_id, scope_type, shop_id, tool_key, risk_class, input_hash, outcome, idempotency_key) values (%L, 3, %L, 'shop', %L, 'catalog.search', 'read', %L, 'failed', 'k3')$q$, current_setting('test.run_a'), current_setting('test.agent_a'), current_setting('test.shop_a'), repeat('a', 64)), '23514');
select pg_temp.expect_error($q$update public.ai_tool_calls set outcome = 'failed'$q$, '42501');
select pg_temp.expect_error($q$delete from public.ai_tool_calls$q$, '42501');

-- 4. Updating a run: counters up only, identity fixed, one end, then frozen -----------------------------------------------
update public.ai_agent_runs set steps = 2, tool_calls = 2, input_tokens = 100, output_tokens = 20, cost_micros = 500, attempts = 2, last_attempt_at = now() where id = current_setting('test.run_a')::uuid;
select pg_temp.expect_error(format($q$update public.ai_agent_runs set attempts = 1 where id = %L$q$, current_setting('test.run_a')), 'CD026');
select pg_temp.expect_error(format($q$update public.ai_agent_runs set correlation_id = 'x' where id = %L$q$, current_setting('test.run_a')), '42501');
select pg_temp.expect_error(format($q$update public.ai_agent_runs set attempts = 51 where id = %L$q$, current_setting('test.run_a')), '23514');
select pg_temp.expect_error(format($q$update public.ai_agent_runs set steps = 1 where id = %L$q$, current_setting('test.run_a')), 'CD026');
select pg_temp.expect_error(format($q$update public.ai_agent_runs set agent_id = %L where id = %L$q$, current_setting('test.agent_b'), current_setting('test.run_a')), '42501');
select pg_temp.expect_error(format($q$update public.ai_agent_runs set status = 'succeeded', ended_at = now() where id = %L$q$, current_setting('test.run_a')), '23514');
select pg_temp.expect_error(format($q$update public.ai_agent_runs set status = 'succeeded', end_reason = 'completed' where id = %L$q$, current_setting('test.run_a')), '23514');
select pg_temp.expect_error(format($q$update public.ai_agent_runs set steps = 101 where id = %L$q$, current_setting('test.run_a')), '23514');
select pg_temp.expect_error(format($q$delete from public.ai_agent_runs where id = %L$q$, current_setting('test.run_a')), '42501');
update public.ai_agent_runs set status = 'stopped', end_reason = 'max_steps', ended_at = now() where id = current_setting('test.run_a')::uuid;
select pg_temp.expect_error(format($q$update public.ai_agent_runs set steps = 3 where id = %L$q$, current_setting('test.run_a')), 'CD025');
select pg_temp.expect_error(format($q$insert into public.ai_tool_calls (run_id, seq, agent_id, scope_type, shop_id, tool_key, risk_class, input_hash, outcome, idempotency_key) values (%L, 3, %L, 'shop', %L, 'catalog.search', 'read', %L, 'executed', 'k3')$q$, current_setting('test.run_a'), current_setting('test.agent_a'), current_setting('test.shop_a'), repeat('a', 64)), 'CD025');
-- A finished run frees its thread: a new run on the same thread may start (another trigger).
insert into public.ai_agent_runs (agent_id, scope_type, shop_id, agent_kind, trigger_type, trigger_ref, thread_key)
values (current_setting('test.agent_a')::uuid, 'shop', current_setting('test.shop_a')::uuid, 'customer_chat', 'customer_message', 'm3', 'conv:1');
reset role;

-- 5. Only the backend writes: a job (system) or an agent run (ai) may, a human request (user) may not -----------------------------
set local role app_worker;
select set_config('app.actor_type', 'user', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select pg_temp.expect_error(format($q$insert into public.ai_agent_runs (agent_id, scope_type, shop_id, agent_kind, trigger_type, trigger_ref) values (%L, 'shop', %L, 'customer_chat', 'manual', 'h1')$q$, current_setting('test.agent_a'), current_setting('test.shop_a')), 'CD020');
select pg_temp.expect_error(format($q$update public.ai_agent_runs set steps = 5 where trigger_ref = 'm3'$q$), 'CD020');
-- The agent transaction (actor ai) may start and update a run and record a tool call.
select set_config('app.actor_type', 'ai', true);
update public.ai_agent_runs set steps = 1 where trigger_ref = 'm3';
insert into public.ai_tool_calls (run_id, seq, agent_id, scope_type, shop_id, tool_key, risk_class, input_hash, outcome, idempotency_key)
select r.id, 1, r.agent_id, 'shop', r.shop_id, 'catalog.search', 'read', repeat('c', 64), 'executed', 'ai-k1' from public.ai_agent_runs r where r.trigger_ref = 'm3';
reset role;

-- 6. Shop isolation and the API: read only, own shop only ----------------------------------------------------------------
set local role app_worker;
select set_config('app.actor_type', 'system', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$ begin
  if (select count(*) from public.ai_agent_runs) <> 0 or (select count(*) from public.ai_tool_calls) <> 0 then raise exception 'shop B must see nothing of shop A'; end if;
end $$;
reset role;
set local role app_api;
select set_config('app.actor_type', 'user', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
do $$ begin
  if (select count(*) from public.ai_agent_runs) <> 2 or (select count(*) from public.ai_tool_calls) <> 3 then raise exception 'the API must read the runs and calls of its own shop'; end if;
end $$;
select pg_temp.expect_error(format($q$insert into public.ai_agent_runs (agent_id, scope_type, shop_id, agent_kind, trigger_type) values (%L, 'shop', %L, 'customer_chat', 'manual')$q$, current_setting('test.agent_a'), current_setting('test.shop_a')), '42501');
select pg_temp.expect_error($q$update public.ai_agent_runs set steps = 1$q$, '42501');
reset role;

-- 7. The runs and calls go with the shop ---------------------------------------------------------------------------------
select set_config('app.actor_type', 'user', true);
delete from public.shops where id = current_setting('test.shop_a')::uuid;
do $$ begin
  if exists (select 1 from public.ai_agent_runs) or exists (select 1 from public.ai_tool_calls) then raise exception 'runs and tool calls must go with the shop'; end if;
end $$;

rollback;
