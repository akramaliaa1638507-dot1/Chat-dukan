-- Phase 137 (old name 39B part 8): checks for migration 20261218120000_ai_request_human.sql (the assistant asks for a person). Needs migrations 54 and 55.
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/ai_request_human.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Rows are seeded as the superuser with triggers off (session_replication_role = replica).
-- SQLSTATE: 42501 not an AI run or no right, CD137 agent or run of another shop, CD138 daily cap reached, CD139 conversation closed, P0002 no such conversation, 22023 bad cap, 23514 check.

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
  ('a0000000-0000-4000-8000-000000137a01', 'shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'active', 2),
  ('b0000000-0000-4000-8000-000000137a01', 'shop', current_setting('test.shop_b')::uuid, 'merchant_assistant', 'active', 2)
on conflict (shop_id, kind) do update set status = 'active';
insert into public.ai_agent_runs (id, agent_id, scope_type, shop_id, agent_kind, trigger_type, status, end_reason, ended_at) values
  ('a0000000-0000-4000-8000-000000137b01', (select id from public.ai_agents where shop_id = current_setting('test.shop_a')::uuid and kind = 'merchant_assistant'), 'shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'merchant_message', 'succeeded', 'done', now()),
  ('a0000000-0000-4000-8000-000000137b02', (select id from public.ai_agents where shop_id = current_setting('test.shop_a')::uuid and kind = 'merchant_assistant'), 'shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'merchant_message', 'succeeded', 'done', now()),
  ('b0000000-0000-4000-8000-000000137b01', (select id from public.ai_agents where shop_id = current_setting('test.shop_b')::uuid and kind = 'merchant_assistant'), 'shop', current_setting('test.shop_b')::uuid, 'merchant_assistant', 'merchant_message', 'succeeded', 'done', now());
insert into public.customers (id, shop_id, display_name) values
  ('a0000000-0000-4000-8000-000000137d01', current_setting('test.shop_a')::uuid, 'Customer a1'),
  ('a0000000-0000-4000-8000-000000137d02', current_setting('test.shop_a')::uuid, 'Customer a2'),
  ('a0000000-0000-4000-8000-000000137d03', current_setting('test.shop_a')::uuid, 'Customer a3'),
  ('b0000000-0000-4000-8000-000000137d01', current_setting('test.shop_b')::uuid, 'Customer b1');
insert into public.channel_identities (id, shop_id, customer_id, channel_key, external_id) values
  ('a0000000-0000-4000-8000-000000137e01', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000137d01', 'whatsapp', '92300000137a1'),
  ('a0000000-0000-4000-8000-000000137e02', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000137d02', 'whatsapp', '92300000137a2'),
  ('a0000000-0000-4000-8000-000000137e03', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000137d03', 'whatsapp', '92300000137a3'),
  ('b0000000-0000-4000-8000-000000137e01', current_setting('test.shop_b')::uuid, 'b0000000-0000-4000-8000-000000137d01', 'whatsapp', '92300000137b1');
insert into public.conversations (id, shop_id, customer_id, channel_identity_id, channel_key) values
  ('a0000000-0000-4000-8000-000000137c01', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000137d01', 'a0000000-0000-4000-8000-000000137e01', 'whatsapp'),
  ('a0000000-0000-4000-8000-000000137c02', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000137d02', 'a0000000-0000-4000-8000-000000137e02', 'whatsapp'),
  ('b0000000-0000-4000-8000-000000137c01', current_setting('test.shop_b')::uuid, 'b0000000-0000-4000-8000-000000137d01', 'b0000000-0000-4000-8000-000000137e01', 'whatsapp');
insert into public.conversations (id, shop_id, customer_id, channel_identity_id, channel_key, status, closed_at) values
  ('a0000000-0000-4000-8000-000000137c03', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000137d03', 'a0000000-0000-4000-8000-000000137e03', 'whatsapp', 'closed', now());
set local session_replication_role = origin;

-- 1. The handoff: the conversation waits for a person and the assistant is stopped; the reason is stored as a handoff note ---------------------------------------
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'ai', true);
do $$
declare
  r record;
  r2 record;
begin
  select * into r from private.ai_request_human('a0000000-0000-4000-8000-000000137c01', 'Customer wants a manager.', 2, 'a0000000-0000-4000-8000-000000137a01', 'a0000000-0000-4000-8000-000000137b01');
  if not r.created then raise exception 'the first handoff must be created: %', r; end if;
  select * into r2 from private.ai_request_human('a0000000-0000-4000-8000-000000137c01', 'Customer wants a manager.', 2, 'a0000000-0000-4000-8000-000000137a01', 'a0000000-0000-4000-8000-000000137b01');
  if r2.created or r2.handoff_id <> r.handoff_id then raise exception 'a repeat must return the same handoff: %', r2; end if;
  -- another run, another reason, but the conversation already waits: nothing new, nothing counted
  select * into r2 from private.ai_request_human('a0000000-0000-4000-8000-000000137c01', 'Still angry.', 2, 'a0000000-0000-4000-8000-000000137a01', 'a0000000-0000-4000-8000-000000137b02');
  if r2.created or r2.handoff_id <> r.handoff_id then raise exception 'a conversation that already waits must return its handoff: %', r2; end if;
end $$;
reset role;
do $$
begin
  if not exists (select 1 from public.conversations c where c.id = 'a0000000-0000-4000-8000-000000137c01' and c.status = 'pending_merchant' and c.ai_mode = 'human') then raise exception 'the conversation must wait for a person with the assistant stopped'; end if;
  if (select count(*) from public.ai_notes n where n.kind = 'handoff') <> 1 then raise exception 'exactly one handoff note must exist'; end if;
  if exists (select 1 from public.conversations c where c.id = 'a0000000-0000-4000-8000-000000137c02' and (c.status <> 'open' or c.ai_mode <> 'on')) then raise exception 'another conversation must not change'; end if;
end $$;

-- 2. The cap counts handoffs only (cap 2): a second conversation passes, a third handoff is refused; notes and handoffs do not count against each other ----------------
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'ai', true);
select * from private.ai_request_human('a0000000-0000-4000-8000-000000137c02', 'Refund dispute.', 2, 'a0000000-0000-4000-8000-000000137a01', 'a0000000-0000-4000-8000-000000137b02');
select * from private.ai_add_note('a0000000-0000-4000-8000-000000137c02', 'A plain note.', 1, 'a0000000-0000-4000-8000-000000137a01', 'a0000000-0000-4000-8000-000000137b02');
reset role;
-- a person lets the assistant reply again on c1 (done here as the superuser, triggers off)
set local session_replication_role = replica;
update public.conversations set status = 'open', ai_mode = 'on' where id = 'a0000000-0000-4000-8000-000000137c01';
set local session_replication_role = origin;
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$select * from private.ai_request_human('a0000000-0000-4000-8000-000000137c01', 'Third of the day.', 2, 'a0000000-0000-4000-8000-000000137a01', 'a0000000-0000-4000-8000-000000137b02')$q$, 'CD138');
select pg_temp.expect_error($q$select * from private.ai_add_note('a0000000-0000-4000-8000-000000137c01', 'Second plain note.', 1, 'a0000000-0000-4000-8000-000000137a01', 'a0000000-0000-4000-8000-000000137b02')$q$, 'CD138');

-- 3. Refusals ---------------------------------------------------------------------------------------------------------------------------------------------
select pg_temp.expect_error($q$select * from private.ai_request_human('a0000000-0000-4000-8000-000000137c03', 'x', 50, 'a0000000-0000-4000-8000-000000137a01', 'a0000000-0000-4000-8000-000000137b01')$q$, 'CD139');
select pg_temp.expect_error($q$select * from private.ai_request_human('b0000000-0000-4000-8000-000000137c01', 'x', 50, 'a0000000-0000-4000-8000-000000137a01', 'a0000000-0000-4000-8000-000000137b01')$q$, 'P0002');
select pg_temp.expect_error($q$select * from private.ai_request_human('a0000000-0000-4000-8000-000000137c01', 'x', 50, 'b0000000-0000-4000-8000-000000137a01', 'a0000000-0000-4000-8000-000000137b01')$q$, 'CD137');
select pg_temp.expect_error($q$select * from private.ai_request_human('a0000000-0000-4000-8000-000000137c01', 'x', 50, 'a0000000-0000-4000-8000-000000137a01', 'b0000000-0000-4000-8000-000000137b01')$q$, 'CD137');
select pg_temp.expect_error($q$select * from private.ai_request_human('a0000000-0000-4000-8000-000000137c01', 'x', 0, 'a0000000-0000-4000-8000-000000137a01', 'a0000000-0000-4000-8000-000000137b01')$q$, '22023');
select pg_temp.expect_error($q$select * from private.ai_request_human('a0000000-0000-4000-8000-000000137c01', '', 50, 'a0000000-0000-4000-8000-000000137a01', 'a0000000-0000-4000-8000-000000137b01')$q$, '23514');
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error($q$select * from private.ai_request_human('a0000000-0000-4000-8000-000000137c01', 'x', 50, 'a0000000-0000-4000-8000-000000137a01', 'a0000000-0000-4000-8000-000000137b01')$q$, '42501');
reset role;
set local role app_api;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select pg_temp.expect_error($q$select * from private.ai_request_human('a0000000-0000-4000-8000-000000137c01', 'x', 50, 'a0000000-0000-4000-8000-000000137a01', 'a0000000-0000-4000-8000-000000137b01')$q$, '42501');
reset role;

rollback;
