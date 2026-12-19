-- Phase 141 (old name 39B part 11): checks for migration 20261220120000_followup_tasks.sql (follow-up tasks of the merchant AI).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/followup_tasks.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Rows are seeded as the superuser with triggers off (session_replication_role = replica).
-- SQLSTATE: 42501 not an AI run or no right, CD141 agent or run of another shop, CD138 daily cap reached, CD143 20 open tasks on one conversation, P0002 no such conversation, 22023 bad cap, 23514 check.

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

insert into auth.users (id, aud, role, email) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0123', 'authenticated', 'authenticated', 'a123@example.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0123', 'authenticated', 'authenticated', 'b123@example.test');
insert into public.profiles (user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0123'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0123');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0123', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0123', 'Shop A', 'shop-a-test123', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0123', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0123', 'Shop B', 'shop-b-test123', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- Seed. Shop A: conversations c1 and c2 (open, AI on) and c3 (closed). Shop B: one conversation.
set local session_replication_role = replica;
insert into public.ai_agents (id, scope_type, shop_id, kind, status, autonomy_level) values
  ('a0000000-0000-4000-8000-000000141a01', 'shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'active', 2),
  ('b0000000-0000-4000-8000-000000141a01', 'shop', current_setting('test.shop_b')::uuid, 'merchant_assistant', 'active', 2)
on conflict (shop_id, kind) do update set status = 'active';
insert into public.ai_agent_runs (id, agent_id, scope_type, shop_id, agent_kind, trigger_type, status, end_reason, ended_at) values
  ('a0000000-0000-4000-8000-000000141b01', (select id from public.ai_agents where shop_id = current_setting('test.shop_a')::uuid and kind = 'merchant_assistant'), 'shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'merchant_message', 'succeeded', 'done', now()),
  ('a0000000-0000-4000-8000-000000141b02', (select id from public.ai_agents where shop_id = current_setting('test.shop_a')::uuid and kind = 'merchant_assistant'), 'shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'merchant_message', 'succeeded', 'done', now()),
  ('b0000000-0000-4000-8000-000000141b01', (select id from public.ai_agents where shop_id = current_setting('test.shop_b')::uuid and kind = 'merchant_assistant'), 'shop', current_setting('test.shop_b')::uuid, 'merchant_assistant', 'merchant_message', 'succeeded', 'done', now());
insert into public.conversations (id, shop_id, customer_id, channel_identity_id, channel_key) values
  ('a0000000-0000-4000-8000-000000141c01', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000141d01', 'a0000000-0000-4000-8000-000000141e01', 'whatsapp'),
  ('a0000000-0000-4000-8000-000000141c02', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000141d02', 'a0000000-0000-4000-8000-000000141e02', 'whatsapp'),
  ('b0000000-0000-4000-8000-000000141c01', current_setting('test.shop_b')::uuid, 'b0000000-0000-4000-8000-000000141d01', 'b0000000-0000-4000-8000-000000141e01', 'whatsapp');
insert into public.conversations (id, shop_id, customer_id, channel_identity_id, channel_key, status, closed_at) values
  ('a0000000-0000-4000-8000-000000141c03', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000141d03', 'a0000000-0000-4000-8000-000000141e03', 'whatsapp', 'closed', now());
set local session_replication_role = origin;

-- 1. A task: created by the function; a repeat (same run, conversation, title) is the same task and is not counted again ---------------------------------------
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'ai', true);
do $$
declare
  r record;
  r2 record;
begin
  select * into r from private.ai_create_followup('a0000000-0000-4000-8000-000000141c01', '  Call Ali about the refund  ', now() + interval '1 day', 3, 'a0000000-0000-4000-8000-000000141a01', 'a0000000-0000-4000-8000-000000141b01');
  if not r.created then raise exception 'the first task must be created: %', r; end if;
  select * into r2 from private.ai_create_followup('a0000000-0000-4000-8000-000000141c01', 'Call Ali about the refund', now() + interval '1 day', 3, 'a0000000-0000-4000-8000-000000141a01', 'a0000000-0000-4000-8000-000000141b01');
  if r2.created or r2.task_id <> r.task_id then raise exception 'a repeat must return the same task: %', r2; end if;
  select * into r2 from private.ai_create_followup('a0000000-0000-4000-8000-000000141c01', 'Check delivery', null, 3, 'a0000000-0000-4000-8000-000000141a01', 'a0000000-0000-4000-8000-000000141b01');
  if not r2.created then raise exception 'a task without a due time must be created: %', r2; end if;
end $$;
reset role;
do $$
begin
  if not exists (select 1 from public.followup_tasks t where t.conversation_id = 'a0000000-0000-4000-8000-000000141c01' and t.title = 'Call Ali about the refund' and t.status = 'open' and t.done_at is null and t.due_at is not null) then raise exception 'the first task is wrong (title must be trimmed, status open)'; end if;
  if (select count(*) from public.followup_tasks) <> 2 then raise exception 'two tasks expected'; end if;
end $$;

-- 2. The daily cap (3): a third passes, a fourth is refused; a retry of an existing task is still allowed ------------------------------------------------------
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'ai', true);
select * from private.ai_create_followup('a0000000-0000-4000-8000-000000141c02', 'Send the size chart', null, 3, 'a0000000-0000-4000-8000-000000141a01', 'a0000000-0000-4000-8000-000000141b02');
select pg_temp.expect_error($q$select * from private.ai_create_followup('a0000000-0000-4000-8000-000000141c02', 'Fourth of the day', null, 3, 'a0000000-0000-4000-8000-000000141a01', 'a0000000-0000-4000-8000-000000141b02')$q$, 'CD138');
do $$
begin
  if (select created from private.ai_create_followup('a0000000-0000-4000-8000-000000141c02', 'Send the size chart', null, 3, 'a0000000-0000-4000-8000-000000141a01', 'a0000000-0000-4000-8000-000000141b02')) then raise exception 'a repeated task must not be created again'; end if;
end $$;

-- 3. Refusals ---------------------------------------------------------------------------------------------------------------------------------------------
select pg_temp.expect_error($q$select * from private.ai_create_followup('b0000000-0000-4000-8000-000000141c01', 'x', null, 50, 'a0000000-0000-4000-8000-000000141a01', 'a0000000-0000-4000-8000-000000141b01')$q$, 'P0002');
select pg_temp.expect_error($q$select * from private.ai_create_followup('a0000000-0000-4000-8000-000000141c01', 'x', null, 50, 'b0000000-0000-4000-8000-000000141a01', 'a0000000-0000-4000-8000-000000141b01')$q$, 'CD137');
select pg_temp.expect_error($q$select * from private.ai_create_followup('a0000000-0000-4000-8000-000000141c01', 'x', null, 50, 'a0000000-0000-4000-8000-000000141a01', 'b0000000-0000-4000-8000-000000141b01')$q$, 'CD137');
select pg_temp.expect_error($q$select * from private.ai_create_followup('a0000000-0000-4000-8000-000000141c01', 'x', null, 0, 'a0000000-0000-4000-8000-000000141a01', 'a0000000-0000-4000-8000-000000141b01')$q$, '22023');
select pg_temp.expect_error($q$select * from private.ai_create_followup('a0000000-0000-4000-8000-000000141c01', 'x', now() - interval '1 day', 50, 'a0000000-0000-4000-8000-000000141a01', 'a0000000-0000-4000-8000-000000141b01')$q$, '22023');
select pg_temp.expect_error($q$select * from private.ai_create_followup('a0000000-0000-4000-8000-000000141c01', 'x', now() + interval '400 days', 50, 'a0000000-0000-4000-8000-000000141a01', 'a0000000-0000-4000-8000-000000141b01')$q$, '22023');
select pg_temp.expect_error($q$select * from private.ai_create_followup('a0000000-0000-4000-8000-000000141c01', '', null, 50, 'a0000000-0000-4000-8000-000000141a01', 'a0000000-0000-4000-8000-000000141b01')$q$, '23514');
select pg_temp.expect_error($q$select * from private.ai_create_followup('a0000000-0000-4000-8000-000000141c01', repeat('x', 201), null, 50, 'a0000000-0000-4000-8000-000000141a01', 'a0000000-0000-4000-8000-000000141b01')$q$, '23514');
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error($q$select * from private.ai_create_followup('a0000000-0000-4000-8000-000000141c01', 'x', null, 50, 'a0000000-0000-4000-8000-000000141a01', 'a0000000-0000-4000-8000-000000141b01')$q$, '42501');
reset role;
set local role app_api;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select pg_temp.expect_error($q$select * from private.ai_create_followup('a0000000-0000-4000-8000-000000141c01', 'x', null, 50, 'a0000000-0000-4000-8000-000000141a01', 'a0000000-0000-4000-8000-000000141b01')$q$, '42501');
reset role;

-- 4. 20 open tasks on one conversation: the 21st is refused (cap raised so only this rule applies; c1 already has 2 open) ------------------------------------
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'ai', true);
do $$
declare i integer;
begin
  for i in 1..18 loop
    perform * from private.ai_create_followup('a0000000-0000-4000-8000-000000141c01', 'Bulk task ' || i, null, 1000, 'a0000000-0000-4000-8000-000000141a01', 'a0000000-0000-4000-8000-000000141b01');
  end loop;
end $$;
select pg_temp.expect_error($q$select * from private.ai_create_followup('a0000000-0000-4000-8000-000000141c01', 'The 21st task', null, 1000, 'a0000000-0000-4000-8000-000000141a01', 'a0000000-0000-4000-8000-000000141b01')$q$, 'CD143');
reset role;

-- 5. No role writes the table by hand; a person may only finish an open task, once; the shop wall holds ------------------------------------------------------------
set local role app_api;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select pg_temp.expect_error($q$insert into public.followup_tasks (shop_id, conversation_id, agent_id, run_id, title) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000141c01', 'a0000000-0000-4000-8000-000000141a01', 'a0000000-0000-4000-8000-000000141b01', 'by hand')$q$, '42501');
select pg_temp.expect_error($q$delete from public.followup_tasks$q$, '42501');
select pg_temp.expect_error($q$update public.followup_tasks set title = 'changed'$q$, '42501');
do $$
declare n integer;
begin
  update public.followup_tasks set status = 'done', done_at = now() where conversation_id = 'a0000000-0000-4000-8000-000000141c02';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'one open task of c2 must become done, got %', n; end if;
  update public.followup_tasks set status = 'done', done_at = now() where conversation_id = 'a0000000-0000-4000-8000-000000141c02';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'a done task must not be changed again, got %', n; end if;
  update public.followup_tasks set status = 'open', done_at = null where conversation_id = 'a0000000-0000-4000-8000-000000141c02';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'a done task must not be reopened, got %', n; end if;
end $$;
select pg_temp.expect_error($q$update public.followup_tasks set status = 'done' where conversation_id = 'a0000000-0000-4000-8000-000000141c01'$q$, '23514');
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$
begin
  if (select count(*) from public.followup_tasks) <> 0 then raise exception 'shop B must see none of the tasks of shop A'; end if;
end $$;
reset role;

-- 6. The worker may read and delete only inside a privacy request -------------------------------------------------------------------------------------------
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
do $$
begin
  if (select count(*) from public.followup_tasks) <> 0 then raise exception 'the worker must see no tasks outside a privacy request'; end if;
end $$;
select set_config('app.privacy_request', 'on', true);
do $$
declare n integer;
begin
  delete from public.followup_tasks t using public.conversations c where t.shop_id = c.shop_id and t.conversation_id = c.id and c.customer_id = 'a0000000-0000-4000-8000-000000141d02';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'the erase of customer 2 must delete exactly 1 task, got %', n; end if;
end $$;
reset role;

rollback;
