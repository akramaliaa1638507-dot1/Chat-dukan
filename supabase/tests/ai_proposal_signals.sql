-- Phase 86 (old name 33C-3b-3): checks for migration 20261203140000_ai_proposal_signals.sql (live signals for action proposals). Needs Supabase Realtime.
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/ai_proposal_signals.sql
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
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test86', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test86', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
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

reset role;

-- user C is a member of shop A through a custom role with NO permission
insert into auth.users (id, aud, role, email) values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'authenticated', 'authenticated', 'c86@example.test');
insert into public.profiles (user_id) values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
insert into public.roles (id, shop_id, key, name) values ('cc000000-0000-4000-8000-0000000000e1', current_setting('test.shop_a')::uuid, 'no_perms_86', 'No permissions');
insert into public.memberships (shop_id, user_id, role_id) values (current_setting('test.shop_a')::uuid, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'cc000000-0000-4000-8000-0000000000e1');

select set_config('test.topic_a', 'shop:' || current_setting('test.shop_a') || ':proposals', true);
select set_config('test.topic_b', 'shop:' || current_setting('test.shop_b') || ':proposals', true);
delete from realtime.messages where topic in (current_setting('test.topic_a'), current_setting('test.topic_b'));

-- 1. A new proposal sends one signal with a kind and an id only --------------------------------------------------------------------
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.actor_type', 'system', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
insert into public.ai_action_proposals (shop_id, agent_id, run_id, tool_key, input, summary)
values (current_setting('test.shop_a')::uuid, current_setting('test.agent_a')::uuid, current_setting('test.run_a')::uuid, 'test.sensitive', '{"secret":"Ayesha Secret 0300"}', 'Give a secret discount');
select set_config('test.p1', (select id::text from public.ai_action_proposals limit 1), true);
reset role;

do $$
declare n int;
begin
  select count(*) into n from realtime.messages where topic = current_setting('test.topic_a') and event = 'changed' and private
     and payload->>'kind' = 'proposal' and payload->>'id' = current_setting('test.p1');
  if n <> 1 then raise exception 'expected exactly one proposal signal naming the proposal, got %', n; end if;
  select count(*) into n from realtime.messages where topic = current_setting('test.topic_a') and (select count(*) from jsonb_object_keys(payload)) <> 2;
  if n <> 0 then raise exception 'a signal must hold only kind and id'; end if;
  select count(*) into n from realtime.messages where topic = current_setting('test.topic_a')
     and (payload::text ilike '%secret%' or payload::text ilike '%test.sensitive%' or payload::text ilike '%discount%');
  if n <> 0 then raise exception 'a signal carried the input, the tool key or the summary'; end if;
  select count(*) into n from realtime.messages where topic = current_setting('test.topic_b');
  if n <> 0 then raise exception 'shop B channel got % signals from shop A work', n; end if;
end $$;

-- 2. A change of state sends one more; each later change sends another ---------------------------------------------------------------
delete from realtime.messages where topic = current_setting('test.topic_a');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.actor_type', 'user', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
update public.ai_action_proposals set status = 'approved', decided_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', decided_at = now() where id = current_setting('test.p1')::uuid;
reset role;
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.actor_type', 'system', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
update public.ai_action_proposals set status = 'executing' where id = current_setting('test.p1')::uuid;
reset role;
do $$
declare n int;
begin
  select count(*) into n from realtime.messages where topic = current_setting('test.topic_a') and payload->>'id' = current_setting('test.p1');
  if n <> 2 then raise exception 'approve and start must send two signals, got %', n; end if;
end $$;

-- 3. Listening: ai.use of this shop only -------------------------------------------------------------------------------------------
select set_config('realtime.topic', current_setting('test.topic_a'), true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
do $$
declare n int;
begin
  select count(*) into n from realtime.messages;
  if n < 1 then raise exception 'the owner of shop A must receive the proposal signals of shop A, got %', n; end if;
end $$;
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated"}', true);
do $$
declare n int;
begin
  select count(*) into n from realtime.messages;
  if n <> 0 then raise exception 'a member of another shop received % signals', n; end if;
end $$;
select set_config('request.jwt.claims', '{"sub":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","role":"authenticated"}', true);
do $$
declare n int;
begin
  select count(*) into n from realtime.messages;
  if n <> 0 then raise exception 'a member without ai.use received % signals', n; end if;
end $$;
-- a client can not send
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
select pg_temp.expect_error($q$insert into realtime.messages (topic, extension, payload, event, private) values (current_setting('realtime.topic'), 'broadcast', '{"kind":"fake"}', 'changed', true)$q$, '42501');
reset role;

-- malformed topics never match and never raise an error from the uuid cast
select set_config('realtime.topic', 'shop:not-a-uuid:proposals', true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
do $$
declare n int;
begin
  select count(*) into n from realtime.messages;
  if n <> 0 then raise exception 'a malformed topic matched'; end if;
end $$;
reset role;
do $$
begin
  if private.can_listen_proposals(null) or private.can_listen_proposals('') or private.can_listen_proposals('shop:' || current_setting('test.shop_a') || ':inbox') then
    raise exception 'can_listen_proposals accepted a wrong topic';
  end if;
end $$;

rollback;
select 'proposal signals ok';
