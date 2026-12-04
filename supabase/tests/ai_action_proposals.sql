-- Phase 33C-1: checks for migration 20261203120000_ai_action_proposals.sql (ai_action_proposals).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/ai_action_proposals.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run.
-- SQLSTATE codes: 42501 rights or row security, 23514 check, CD050 not created by the backend or not undecided, CD051 agent or run of another shop,
-- CD052 a fixed column changed, CD053 a forbidden transition, CD054 wrong actor or no ai.approve, CD055 expiry rule.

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

-- Two users, two shops, one agent each ------------------------------------------------------------------------------------
insert into auth.users (id, aud, role, email)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b@example.test');
insert into public.profiles (user_id) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test33c', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test33c', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.actor_type', 'user', true);
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
insert into public.ai_agents (scope_type, shop_id, kind, status) values ('shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'active');
select set_config('test.agent_a', (select id::text from public.ai_agents where shop_id = current_setting('test.shop_a')::uuid), true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
insert into public.ai_agents (scope_type, shop_id, kind, status) values ('shop', current_setting('test.shop_b')::uuid, 'merchant_assistant', 'active');
select set_config('test.agent_b', (select id::text from public.ai_agents where shop_id = current_setting('test.shop_b')::uuid), true);
reset role;

-- 1. Catalog: rights -------------------------------------------------------------------------------------------------------
do $$
begin
  if has_table_privilege('app_api', 'public.ai_action_proposals', 'INSERT') or has_table_privilege('app_api', 'public.ai_action_proposals', 'DELETE')
     or has_table_privilege('app_worker', 'public.ai_action_proposals', 'DELETE') then
    raise exception 'nobody deletes a proposal and the API never creates one';
  end if;
  if has_column_privilege('app_api', 'public.ai_action_proposals', 'input', 'UPDATE') or has_column_privilege('app_api', 'public.ai_action_proposals', 'summary', 'UPDATE')
     or has_column_privilege('app_api', 'public.ai_action_proposals', 'expires_at', 'UPDATE') or has_column_privilege('app_worker', 'public.ai_action_proposals', 'input', 'UPDATE')
     or has_column_privilege('app_worker', 'public.ai_action_proposals', 'decided_by', 'UPDATE') then
    raise exception 'the content, the expiry and the decider never change by a right';
  end if;
  if has_table_privilege('anon', 'public.ai_action_proposals', 'SELECT') or has_table_privilege('authenticated', 'public.ai_action_proposals', 'SELECT')
     or has_table_privilege('app_platform_ai', 'public.ai_action_proposals', 'SELECT') then
    raise exception 'no client or platform AI access';
  end if;
end $$;

-- A run of agent A, made by the backend -------------------------------------------------------------------------------------
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.actor_type', 'system', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
insert into public.ai_agent_runs (agent_id, scope_type, shop_id, agent_kind, trigger_type) values (current_setting('test.agent_a')::uuid, 'shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'manual');
select set_config('test.run_a', (select id::text from public.ai_agent_runs where shop_id = current_setting('test.shop_a')::uuid limit 1), true);

-- 2. The backend creates proposals ---------------------------------------------------------------------------------------------
insert into public.ai_action_proposals (shop_id, agent_id, run_id, tool_key, input, summary, evidence)
values (current_setting('test.shop_a')::uuid, current_setting('test.agent_a')::uuid, current_setting('test.run_a')::uuid, 'test.sensitive', '{"x": 1}', 'Do the sensitive thing', '[]');
do $$
declare v record;
begin
  select * into v from public.ai_action_proposals;
  if v.status <> 'proposed' or v.scope_type <> 'shop' then raise exception 'a proposal starts as proposed in shop scope'; end if;
  if v.expires_at < now() + interval '23 hours' or v.expires_at > now() + interval '25 hours' then raise exception 'the default expiry is 24 hours'; end if;
end $$;
-- not proposed, a decision at creation, a bad tool key, an agent or run of another shop, a foreign shop, a big input
select pg_temp.expect_error(format($q$insert into public.ai_action_proposals (shop_id, agent_id, run_id, tool_key, input, summary, status) values (%L, %L, %L, 'test.sensitive', '{}', 's', 'approved')$q$, current_setting('test.shop_a'), current_setting('test.agent_a'), current_setting('test.run_a')), 'CD050');
select pg_temp.expect_error(format($q$insert into public.ai_action_proposals (shop_id, agent_id, run_id, tool_key, input, summary) values (%L, %L, %L, 'Bad Key', '{}', 's')$q$, current_setting('test.shop_a'), current_setting('test.agent_a'), current_setting('test.run_a')), '23514');
select pg_temp.expect_error(format($q$insert into public.ai_action_proposals (shop_id, agent_id, run_id, tool_key, input, summary) values (%L, %L, %L, 'test.sensitive', '{}', 's')$q$, current_setting('test.shop_a'), current_setting('test.agent_b'), current_setting('test.run_a')), 'CD051');
select pg_temp.expect_error(format($q$insert into public.ai_action_proposals (shop_id, agent_id, run_id, tool_key, input, summary) values (%L, %L, %L, 'test.sensitive', '{}', 's')$q$, current_setting('test.shop_b'), current_setting('test.agent_a'), current_setting('test.run_a')), '42501');
select pg_temp.expect_error(format($q$insert into public.ai_action_proposals (shop_id, agent_id, run_id, tool_key, input, summary) values (%L, %L, %L, 'test.sensitive', '[]', 's')$q$, current_setting('test.shop_a'), current_setting('test.agent_a'), current_setting('test.run_a')), '23514');
select set_config('test.proposal_a', (select id::text from public.ai_action_proposals limit 1), true);

-- The backend alone cannot approve; nor can the agent actor; the content cannot change
select pg_temp.expect_error(format($q$update public.ai_action_proposals set status = 'approved', decided_at = now() where id = %L$q$, current_setting('test.proposal_a')), 'CD054');
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error(format($q$update public.ai_action_proposals set status = 'approved', decided_at = now() where id = %L$q$, current_setting('test.proposal_a')), 'CD054');
select pg_temp.expect_error(format($q$update public.ai_action_proposals set status = 'executing' where id = %L$q$, current_setting('test.proposal_a')), 'CD053');
select pg_temp.expect_error(format($q$update public.ai_action_proposals set summary = 'changed' where id = %L$q$, current_setting('test.proposal_a')), '42501');

-- 3. A person decides ---------------------------------------------------------------------------------------------------------
reset role;
set local role app_api;
select set_config('app.actor_type', 'user', true);
-- shop B's owner cannot see or decide it
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$ begin if (select count(*) from public.ai_action_proposals) <> 0 then raise exception 'shop B sees a proposal of shop A'; end if; end $$;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select pg_temp.expect_error(format($q$update public.ai_action_proposals set status = 'approved', decided_by = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', decided_at = now() where id = %L$q$, current_setting('test.proposal_a')), 'CD054');
-- the owner of shop A: only as themselves, the state machine holds
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select pg_temp.expect_error(format($q$update public.ai_action_proposals set status = 'approved', decided_by = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', decided_at = now() where id = %L$q$, current_setting('test.proposal_a')), 'CD054');
select pg_temp.expect_error(format($q$update public.ai_action_proposals set status = 'executed' where id = %L$q$, current_setting('test.proposal_a')), 'CD054');
select pg_temp.expect_error(format($q$update public.ai_action_proposals set status = 'executing' where id = %L$q$, current_setting('test.proposal_a')), 'CD053');
update public.ai_action_proposals set status = 'approved', decided_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', decided_at = now() where id = current_setting('test.proposal_a')::uuid;
-- a decision is taken once: no second decision, no change back
select pg_temp.expect_error(format($q$update public.ai_action_proposals set status = 'rejected', decided_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', decided_at = now() where id = %L$q$, current_setting('test.proposal_a')), 'CD053');
select pg_temp.expect_error(format($q$update public.ai_action_proposals set status = 'proposed' where id = %L$q$, current_setting('test.proposal_a')), 'CD053');

-- 4. The backend executes once ----------------------------------------------------------------------------------------------------
reset role;
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.actor_type', 'system', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
update public.ai_action_proposals set status = 'executing' where id = current_setting('test.proposal_a')::uuid;
select pg_temp.expect_error(format($q$update public.ai_action_proposals set status = 'executing' where id = %L$q$, current_setting('test.proposal_a')), 'CD053');
select pg_temp.expect_error(format($q$update public.ai_action_proposals set status = 'failed' where id = %L$q$, current_setting('test.proposal_a')), '23514'); -- a failure needs a reason code
update public.ai_action_proposals set status = 'executed', executed_at = now() where id = current_setting('test.proposal_a')::uuid;
select pg_temp.expect_error(format($q$update public.ai_action_proposals set status = 'failed', status_reason = 'late' where id = %L$q$, current_setting('test.proposal_a')), 'CD053');

-- 5. Expiry: a person cannot decide an expired proposal; the backend expires it, and only after the time --------------------
insert into public.ai_action_proposals (shop_id, agent_id, run_id, tool_key, input, summary, created_at, expires_at)
values (current_setting('test.shop_a')::uuid, current_setting('test.agent_a')::uuid, current_setting('test.run_a')::uuid, 'test.sensitive', '{}', 'Old one', now() - interval '2 days', now() - interval '1 day'),
       (current_setting('test.shop_a')::uuid, current_setting('test.agent_a')::uuid, current_setting('test.run_a')::uuid, 'test.sensitive', '{}', 'Fresh one', now(), now() + interval '1 day');
select set_config('test.old', (select id::text from public.ai_action_proposals where summary = 'Old one'), true);
select set_config('test.fresh', (select id::text from public.ai_action_proposals where summary = 'Fresh one'), true);
select pg_temp.expect_error(format($q$update public.ai_action_proposals set status = 'expired' where id = %L$q$, current_setting('test.fresh')), 'CD055');
update public.ai_action_proposals set status = 'expired' where id = current_setting('test.old')::uuid;
reset role;
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.actor_type', 'user', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
-- reject the fresh one, a person, as themselves
update public.ai_action_proposals set status = 'rejected', decided_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', decided_at = now() where id = current_setting('test.fresh')::uuid;
do $$
begin
  if (select status from public.ai_action_proposals where id = current_setting('test.fresh')::uuid) <> 'rejected' then raise exception 'rejected'; end if;
  if (select count(*) from public.ai_action_proposals) <> 3 then raise exception 'the shop has its 3 proposals'; end if;
end $$;

rollback;
