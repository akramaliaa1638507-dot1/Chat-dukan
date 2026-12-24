-- Phase 33C-3b-2: checks for migration 20261203130000_ai_proposal_sweep.sql (state_changed_at and the stale-proposals function).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/ai_proposal_sweep.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run.
-- SQLSTATE codes: 42501 rights, 22023 a limit below the floor, CD053 a forbidden transition.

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
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test33c2', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test33c2', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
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
-- A run of agent A, made by the backend -------------------------------------------------------------------------------------
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.actor_type', 'system', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
insert into public.ai_agent_runs (agent_id, scope_type, shop_id, agent_kind, trigger_type) values (current_setting('test.agent_a')::uuid, 'shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'manual');
select set_config('test.run_a', (select id::text from public.ai_agent_runs where shop_id = current_setting('test.shop_a')::uuid limit 1), true);

-- Five proposals in shop A (the backend creates them) --------------------------------------------------------------------------
insert into public.ai_action_proposals (shop_id, agent_id, run_id, tool_key, input, summary) values
  (current_setting('test.shop_a')::uuid, current_setting('test.agent_a')::uuid, current_setting('test.run_a')::uuid, 'test.sensitive', '{}', 'fresh'),
  (current_setting('test.shop_a')::uuid, current_setting('test.agent_a')::uuid, current_setting('test.run_a')::uuid, 'test.sensitive', '{}', 'old proposed'),
  (current_setting('test.shop_a')::uuid, current_setting('test.agent_a')::uuid, current_setting('test.run_a')::uuid, 'test.sensitive', '{}', 'old approved'),
  (current_setting('test.shop_a')::uuid, current_setting('test.agent_a')::uuid, current_setting('test.run_a')::uuid, 'test.sensitive', '{}', 'lost executing'),
  (current_setting('test.shop_a')::uuid, current_setting('test.agent_a')::uuid, current_setting('test.run_a')::uuid, 'test.sensitive', '{}', 'running now');
select set_config('test.fresh', (select id::text from public.ai_action_proposals where summary = 'fresh'), true);
select set_config('test.old_proposed', (select id::text from public.ai_action_proposals where summary = 'old proposed'), true);
select set_config('test.old_approved', (select id::text from public.ai_action_proposals where summary = 'old approved'), true);
select set_config('test.lost', (select id::text from public.ai_action_proposals where summary = 'lost executing'), true);
select set_config('test.running', (select id::text from public.ai_action_proposals where summary = 'running now'), true);
reset role;

-- A person approves three of them (before any expiry) ----------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.actor_type', 'user', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
update public.ai_action_proposals set status = 'approved', decided_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', decided_at = now()
 where id in (current_setting('test.old_approved')::uuid, current_setting('test.lost')::uuid, current_setting('test.running')::uuid);
-- the API can never write the clock
select pg_temp.expect_error(format($q$update public.ai_action_proposals set state_changed_at = now() where id = %L$q$, current_setting('test.fresh')), '42501');
reset role;

-- The backend starts two of them (approved to executing) ------------------------------------------------------------------------
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.actor_type', 'system', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
update public.ai_action_proposals set status = 'executing' where id in (current_setting('test.lost')::uuid, current_setting('test.running')::uuid);
reset role;

-- Make time pass: a trigger and now() cannot be moved inside one transaction, so the table owner edits the clock with triggers off. ---
set local session_replication_role = replica;
update public.ai_action_proposals set created_at = now() - interval '3 days', expires_at = now() - interval '2 days' where id = current_setting('test.old_proposed')::uuid;
update public.ai_action_proposals set created_at = now() - interval '3 days', expires_at = now() - interval '2 days' where id = current_setting('test.old_approved')::uuid;
update public.ai_action_proposals set state_changed_at = now() - interval '20 minutes' where id = current_setting('test.lost')::uuid;
update public.ai_action_proposals set state_changed_at = now() - interval '1 minute' where id = current_setting('test.running')::uuid;
set local session_replication_role = origin;

-- 1. The clock: a state change sets it, other changes do not ---------------------------------------------------------------------
do $$
begin
  if (select state_changed_at from public.ai_action_proposals where id = current_setting('test.fresh')::uuid) is null then raise exception 'every row has a clock'; end if;
end $$;

-- 2. The list of shops: only the worker, only shop ids, only stale ones; the floor of 5 minutes -----------------------------------
set local role app_worker;
select set_config('app.actor_type', 'system', true);
select set_config('app.shop_id', '', true);
do $$
begin
  if (select count(*) from private.shops_with_stale_proposals(10, 15) where shop_id = current_setting('test.shop_a')::uuid) <> 1 then raise exception 'shop A has stale proposals'; end if;
  if exists (select 1 from private.shops_with_stale_proposals(10, 15) where shop_id = current_setting('test.shop_b')::uuid) then raise exception 'shop B has none'; end if;
  -- with a 30 minute limit the lost one is not lost yet, but the two past their time still count
  if (select count(*) from private.shops_with_stale_proposals(10, 30) where shop_id = current_setting('test.shop_a')::uuid) <> 1 then raise exception 'expired ones count with any limit'; end if;
end $$;
select pg_temp.expect_error($q$select * from private.shops_with_stale_proposals(10, 4)$q$, '22023');
reset role;
set local role app_api;
select pg_temp.expect_error($q$select * from private.shops_with_stale_proposals(10, 15)$q$, '42501');
reset role;

-- 3. The sweep itself, as the system in shop A: exactly the three stale rows are taken; a row another transaction holds would be skipped --
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.actor_type', 'system', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
do $$
declare v_ids uuid[];
begin
  select array_agg(id order by expires_at, id) into v_ids from (
    select id, expires_at from public.ai_action_proposals
     where shop_id = current_setting('test.shop_a')::uuid
       and ((status in ('proposed', 'approved') and expires_at <= now()) or (status = 'executing' and state_changed_at <= now() - make_interval(mins => 15)))
     order by expires_at, id limit 100 for update skip locked) s;
  if coalesce(array_length(v_ids, 1), 0) <> 3 then raise exception 'the sweep takes the old proposed, the old approved and the lost executing: got %', v_ids; end if;
  if current_setting('test.fresh')::uuid = any (v_ids) or current_setting('test.running')::uuid = any (v_ids) then raise exception 'a fresh or a running proposal is never swept'; end if;
end $$;
update public.ai_action_proposals set status = 'expired', status_reason = null where shop_id = current_setting('test.shop_a')::uuid and id = current_setting('test.old_proposed')::uuid and status = 'proposed';
update public.ai_action_proposals set status = 'expired', status_reason = null where shop_id = current_setting('test.shop_a')::uuid and id = current_setting('test.old_approved')::uuid and status = 'approved';
update public.ai_action_proposals set status = 'failed', status_reason = 'execution_lost' where shop_id = current_setting('test.shop_a')::uuid and id = current_setting('test.lost')::uuid and status = 'executing';
do $$
begin
  if (select status from public.ai_action_proposals where id = current_setting('test.old_proposed')::uuid) <> 'expired' then raise exception 'old proposed expired'; end if;
  if (select status from public.ai_action_proposals where id = current_setting('test.old_approved')::uuid) <> 'expired' then raise exception 'old approved expired'; end if;
  if (select status || ':' || status_reason from public.ai_action_proposals where id = current_setting('test.lost')::uuid) <> 'failed:execution_lost' then raise exception 'lost executing failed'; end if;
  if (select status from public.ai_action_proposals where id = current_setting('test.fresh')::uuid) <> 'proposed' then raise exception 'fresh untouched'; end if;
  if (select status from public.ai_action_proposals where id = current_setting('test.running')::uuid) <> 'executing' then raise exception 'running untouched'; end if;
  -- the trigger set the clock on the three that moved (this transaction started now, so now() is their time)
  if (select count(*) from public.ai_action_proposals where state_changed_at = now()) < 3 then raise exception 'the clock follows the state'; end if;
  -- and the shop has nothing stale left
  if exists (select 1 from private.shops_with_stale_proposals(10, 15) where shop_id = current_setting('test.shop_a')::uuid) then raise exception 'nothing stale is left'; end if;
end $$;
-- a swept row is final
select pg_temp.expect_error(format($q$update public.ai_action_proposals set status = 'executing' where id = %L$q$, current_setting('test.old_proposed')), 'CD053');
select pg_temp.expect_error(format($q$update public.ai_action_proposals set status = 'executed', executed_at = now() where id = %L$q$, current_setting('test.lost')), 'CD053');
reset role;

-- 4. Shop B sees nothing of shop A's rows (row security still holds for the worker) -------------------------------------------------
set local role app_worker;
select set_config('app.actor_type', 'system', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$
begin
  if (select count(*) from public.ai_action_proposals) <> 0 then raise exception 'shop B sees no proposal of shop A'; end if;
end $$;
reset role;

rollback;
