-- Phase 33B-1: checks for migration 20261130120000_ai_assistant_threads.sql (ai_assistant_threads, ai_assistant_messages, member_permissions).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/ai_assistant_threads.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run
-- (SQLSTATE codes: 42501 permission or row security, 23514 check, 23505 unique, CD030 not the owner of the thread (or not a user), CD031 an answer from a user,
--  CD032 does not match its agent or thread, CD033 owner not an active member with ai.use, CD034 numbering, CD035 archived thread).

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
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test33b', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test33b', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- Agents of shop A (merchant assistant, customer chat) and shop B (merchant assistant) ------------------------------
select set_config('app.actor_type', 'user', true);
insert into public.ai_agents (scope_type, shop_id, kind, status) values
  ('shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'active'),
  ('shop', current_setting('test.shop_a')::uuid, 'customer_chat', 'active'),
  ('shop', current_setting('test.shop_b')::uuid, 'merchant_assistant', 'active');
select set_config('test.agent_a', (select id::text from public.ai_agents where shop_id = current_setting('test.shop_a')::uuid and kind = 'merchant_assistant'), true);
select set_config('test.agent_a_customer', (select id::text from public.ai_agents where shop_id = current_setting('test.shop_a')::uuid and kind = 'customer_chat'), true);
select set_config('test.agent_b', (select id::text from public.ai_agents where shop_id = current_setting('test.shop_b')::uuid and kind = 'merchant_assistant'), true);

-- 1. Catalog: rights --------------------------------------------------------------------------------------------------
do $$
begin
  if has_table_privilege('app_api', 'public.ai_assistant_messages', 'UPDATE') or has_table_privilege('app_worker', 'public.ai_assistant_messages', 'UPDATE')
     or has_table_privilege('app_api', 'public.ai_assistant_messages', 'DELETE') or has_table_privilege('app_worker', 'public.ai_assistant_messages', 'DELETE') then
    raise exception 'messages are append only';
  end if;
  if has_table_privilege('app_worker', 'public.ai_assistant_threads', 'INSERT') or has_table_privilege('app_worker', 'public.ai_assistant_threads', 'UPDATE') or has_table_privilege('app_worker', 'public.ai_assistant_threads', 'DELETE') then
    raise exception 'the worker only reads threads';
  end if;
  if not has_table_privilege('app_api', 'public.ai_assistant_threads', 'DELETE') then raise exception 'the owner may delete a thread'; end if;
  if has_column_privilege('app_api', 'public.ai_assistant_threads', 'user_id', 'UPDATE') or has_column_privilege('app_api', 'public.ai_assistant_threads', 'shop_id', 'UPDATE') or has_column_privilege('app_api', 'public.ai_assistant_threads', 'agent_id', 'UPDATE') then
    raise exception 'the identity of a thread never changes';
  end if;
  if not has_column_privilege('app_api', 'public.ai_assistant_threads', 'title', 'UPDATE') or not has_column_privilege('app_api', 'public.ai_assistant_threads', 'status', 'UPDATE') then raise exception 'title and status may change'; end if;
  if has_table_privilege('anon', 'public.ai_assistant_messages', 'SELECT') or has_table_privilege('authenticated', 'public.ai_assistant_threads', 'SELECT') or has_table_privilege('app_platform_ai', 'public.ai_assistant_messages', 'SELECT') then
    raise exception 'no client or platform AI access';
  end if;
end $$;

-- 2. member_permissions: an owner has ai.use, a stranger gets null ----------------------------------------------------
do $$
begin
  if private.member_permissions(current_setting('test.shop_a')::uuid, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') is null then raise exception 'an owner is an active member'; end if;
  if private.member_permissions(current_setting('test.shop_a')::uuid, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') is not null then raise exception 'a stranger is not a member'; end if;
  if not ('ai.use' = any (private.member_permissions(current_setting('test.shop_a')::uuid, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'))) then raise exception 'the owner role carries ai.use'; end if;
end $$;

-- 3. A thread and its messages, as the owner (API) of shop A -----------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.actor_type', 'user', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);

insert into public.ai_assistant_threads (shop_id, agent_id, user_id, title)
values (current_setting('test.shop_a')::uuid, current_setting('test.agent_a')::uuid, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Sales this week');
select set_config('test.thread_a', (select id::text from public.ai_assistant_threads where shop_id = current_setting('test.shop_a')::uuid), true);

-- a thread on the customer chat agent, a thread for someone else, a thread of shop B's agent in shop A: all refused
select pg_temp.expect_error(format($f$insert into public.ai_assistant_threads (shop_id, agent_id, user_id) values (%L, %L, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$f$, current_setting('test.shop_a'), current_setting('test.agent_a_customer')), 'CD032');
select pg_temp.expect_error(format($f$insert into public.ai_assistant_threads (shop_id, agent_id, user_id) values (%L, %L, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')$f$, current_setting('test.shop_a'), current_setting('test.agent_a')), 'CD030');
select pg_temp.expect_error(format($f$insert into public.ai_assistant_threads (shop_id, agent_id, user_id) values (%L, %L, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$f$, current_setting('test.shop_a'), current_setting('test.agent_b')), 'CD032');
select pg_temp.expect_error($$insert into public.ai_assistant_threads (shop_id, agent_id, user_id, title) values (current_setting('test.shop_a')::uuid, current_setting('test.agent_a')::uuid, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '')$$, '23514');

-- the first user message, then numbering, repeated key, empty text, an answer written by a user
insert into public.ai_assistant_messages (thread_id, shop_id, seq, role, text, client_key)
values (current_setting('test.thread_a')::uuid, current_setting('test.shop_a')::uuid, 1, 'user', 'How did we sell this week?', 'k1');
select set_config('test.msg_1', (select id::text from public.ai_assistant_messages where seq = 1), true);
select pg_temp.expect_error(format($f$insert into public.ai_assistant_messages (thread_id, shop_id, seq, role, text) values (%L, %L, 3, 'user', 'gap')$f$, current_setting('test.thread_a'), current_setting('test.shop_a')), 'CD034');
select pg_temp.expect_error(format($f$insert into public.ai_assistant_messages (thread_id, shop_id, seq, role, text, client_key) values (%L, %L, 2, 'user', 'again', 'k1')$f$, current_setting('test.thread_a'), current_setting('test.shop_a')), '23505');
select pg_temp.expect_error(format($f$insert into public.ai_assistant_messages (thread_id, shop_id, seq, role, text) values (%L, %L, 2, 'user', '')$f$, current_setting('test.thread_a'), current_setting('test.shop_a')), '23514');
select pg_temp.expect_error(format($f$insert into public.ai_assistant_messages (thread_id, shop_id, seq, role, text) values (%L, %L, 2, 'assistant', 'I am the assistant')$f$, current_setting('test.thread_a'), current_setting('test.shop_a')), 'CD031');
select pg_temp.expect_error(format($f$update public.ai_assistant_messages set text = 'x' where thread_id = %L$f$, current_setting('test.thread_a')), '42501');
select pg_temp.expect_error(format($f$delete from public.ai_assistant_messages where thread_id = %L$f$, current_setting('test.thread_a')), '42501');
select pg_temp.expect_error(format($f$update public.ai_assistant_threads set user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' where id = %L$f$, current_setting('test.thread_a')), '42501');

-- 4. The worker: reads the thread, writes ONE answer per run ----------------------------------------------------------
reset role;
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.actor_type', 'system', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);

do $$ begin if (select count(*) from public.ai_assistant_threads) <> 1 then raise exception 'the worker reads the threads of the shop'; end if; end $$;
insert into public.ai_agent_runs (agent_id, scope_type, shop_id, agent_kind, trigger_type, trigger_ref, thread_key, principal_user_id)
values (current_setting('test.agent_a')::uuid, 'shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'merchant_message', current_setting('test.msg_1'), 'assistant:' || current_setting('test.thread_a'), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
select set_config('test.run_1', (select id::text from public.ai_agent_runs where trigger_ref = current_setting('test.msg_1')), true);

insert into public.ai_assistant_messages (thread_id, shop_id, seq, role, text, run_id)
values (current_setting('test.thread_a')::uuid, current_setting('test.shop_a')::uuid, 2, 'assistant', 'You sold 42 orders.', current_setting('test.run_1')::uuid);
select pg_temp.expect_error(format($f$insert into public.ai_assistant_messages (thread_id, shop_id, seq, role, text, run_id) values (%L, %L, 3, 'assistant', 'second answer', %L)$f$, current_setting('test.thread_a'), current_setting('test.shop_a'), current_setting('test.run_1')), '23505');
select pg_temp.expect_error(format($f$insert into public.ai_assistant_messages (thread_id, shop_id, seq, role, text) values (%L, %L, 3, 'user', 'forged user message')$f$, current_setting('test.thread_a'), current_setting('test.shop_a')), 'CD030');
select pg_temp.expect_error(format($f$insert into public.ai_assistant_messages (thread_id, shop_id, seq, role, text) values (%L, %L, 3, 'assistant', 'wrong shop')$f$, current_setting('test.thread_a'), current_setting('test.shop_b')), 'CD032');
select pg_temp.expect_error(format($f$insert into public.ai_assistant_threads (shop_id, agent_id, user_id) values (%L, %L, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$f$, current_setting('test.shop_a'), current_setting('test.agent_a')), '42501');
select pg_temp.expect_error($$update public.ai_assistant_messages set text = 'x'$$, '42501');

-- 5. Isolation: the other shop's owner sees nothing of shop A, and cannot add to its thread -------------------------
reset role;
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.actor_type', 'user', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$
begin
  if (select count(*) from public.ai_assistant_threads) <> 0 or (select count(*) from public.ai_assistant_messages) <> 0 then raise exception 'shop B sees shop A threads'; end if;
end $$;
select pg_temp.expect_error(format($f$insert into public.ai_assistant_messages (thread_id, shop_id, seq, role, text) values (%L, %L, 3, 'user', 'intruder')$f$, current_setting('test.thread_a'), current_setting('test.shop_b')), 'CD032');
-- the same person with the shop A context but NOT as the owner is also blind: another member of the same shop (here: B pretending shop A) is not a member
select set_config('app.shop_id', current_setting('test.shop_a'), true);
do $$ begin if (select count(*) from public.ai_assistant_threads) <> 0 then raise exception 'a non owner sees a private thread'; end if; end $$;

-- 6. The owner archives the thread: it takes no more messages; then deletes it, and the messages go with it ------------
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
update public.ai_assistant_threads set status = 'archived' where id = current_setting('test.thread_a')::uuid;
select pg_temp.expect_error(format($f$insert into public.ai_assistant_messages (thread_id, shop_id, seq, role, text) values (%L, %L, 3, 'user', 'late')$f$, current_setting('test.thread_a'), current_setting('test.shop_a')), 'CD035');
delete from public.ai_assistant_threads where id = current_setting('test.thread_a')::uuid;
do $$ begin if exists (select 1 from public.ai_assistant_messages) then raise exception 'messages go with their thread'; end if; end $$;

rollback;
