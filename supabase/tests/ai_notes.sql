-- Phase 134 (old name 39B part 5): checks for migration 20261217120000_ai_notes.sql (internal notes of the merchant AI).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/ai_notes.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Rows are seeded as the superuser with triggers off (session_replication_role = replica).
-- SQLSTATE: 42501 not an AI run or no right, CD137 agent or run of another shop, CD138 daily cap reached, P0002 no such conversation, 22023 bad cap, 23514 check.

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

-- Seed. Shop A: one conversation c1 (customer 1) and one c2 (customer 2). Shop B: one conversation.
set local session_replication_role = replica;
insert into public.ai_agents (id, scope_type, shop_id, kind, status, autonomy_level) values
  ('a0000000-0000-4000-8000-000000134a01', 'shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'active', 2),
  ('b0000000-0000-4000-8000-000000134a01', 'shop', current_setting('test.shop_b')::uuid, 'merchant_assistant', 'active', 2)
on conflict (shop_id, kind) do update set status = 'active';
insert into public.ai_agent_runs (id, agent_id, scope_type, shop_id, agent_kind, trigger_type, status, end_reason, ended_at) values
  ('a0000000-0000-4000-8000-000000134b01', (select id from public.ai_agents where shop_id = current_setting('test.shop_a')::uuid and kind = 'merchant_assistant'), 'shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'merchant_message', 'succeeded', 'done', now()),
  ('a0000000-0000-4000-8000-000000134b02', (select id from public.ai_agents where shop_id = current_setting('test.shop_a')::uuid and kind = 'merchant_assistant'), 'shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'merchant_message', 'succeeded', 'done', now()),
  ('b0000000-0000-4000-8000-000000134b01', (select id from public.ai_agents where shop_id = current_setting('test.shop_b')::uuid and kind = 'merchant_assistant'), 'shop', current_setting('test.shop_b')::uuid, 'merchant_assistant', 'merchant_message', 'succeeded', 'done', now());
insert into public.conversations (id, shop_id, customer_id, channel_identity_id, channel_key) values
  ('a0000000-0000-4000-8000-000000134c01', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000134d01', 'a0000000-0000-4000-8000-000000134e01', 'whatsapp'),
  ('a0000000-0000-4000-8000-000000134c02', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000134d02', 'a0000000-0000-4000-8000-000000134e02', 'whatsapp'),
  ('b0000000-0000-4000-8000-000000134c01', current_setting('test.shop_b')::uuid, 'b0000000-0000-4000-8000-000000134d01', 'b0000000-0000-4000-8000-000000134e01', 'whatsapp');
set local session_replication_role = origin;

-- 1. The note: written by the function, a repeat (same run, conversation and text) is the same note ----------------------------------------------------------
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'ai', true);
do $$
declare
  r record;
  r2 record;
begin
  select * into r from private.ai_add_note('a0000000-0000-4000-8000-000000134c01', 'Customer asked twice about the delivery date.', 3, 'a0000000-0000-4000-8000-000000134a01', 'a0000000-0000-4000-8000-000000134b01');
  if not r.created then raise exception 'the first note must be created: %', r; end if;
  select * into r2 from private.ai_add_note('a0000000-0000-4000-8000-000000134c01', 'Customer asked twice about the delivery date.', 3, 'a0000000-0000-4000-8000-000000134a01', 'a0000000-0000-4000-8000-000000134b01');
  if r2.created or r2.note_id <> r.note_id then raise exception 'a repeat must return the same note: %', r2; end if;
end $$;

-- 2. The daily cap: two more notes pass (cap 3), the next one is refused; a retry of an existing note is still allowed --------------------------------------
select * from private.ai_add_note('a0000000-0000-4000-8000-000000134c01', 'Second note.', 3, 'a0000000-0000-4000-8000-000000134a01', 'a0000000-0000-4000-8000-000000134b01');
select * from private.ai_add_note('a0000000-0000-4000-8000-000000134c02', 'Third note.', 3, 'a0000000-0000-4000-8000-000000134a01', 'a0000000-0000-4000-8000-000000134b02');
select pg_temp.expect_error($q$select * from private.ai_add_note('a0000000-0000-4000-8000-000000134c02', 'Fourth note.', 3, 'a0000000-0000-4000-8000-000000134a01', 'a0000000-0000-4000-8000-000000134b02')$q$, 'CD138');
do $$
begin
  if (select created from private.ai_add_note('a0000000-0000-4000-8000-000000134c02', 'Third note.', 3, 'a0000000-0000-4000-8000-000000134a01', 'a0000000-0000-4000-8000-000000134b02')) then
    raise exception 'a repeated note must not be created again';
  end if;
end $$;

-- 3. Refusals ---------------------------------------------------------------------------------------------------------------------------------------------
select pg_temp.expect_error($q$select * from private.ai_add_note('b0000000-0000-4000-8000-000000134c01', 'x', 50, 'a0000000-0000-4000-8000-000000134a01', 'a0000000-0000-4000-8000-000000134b01')$q$, 'P0002');
select pg_temp.expect_error($q$select * from private.ai_add_note('a0000000-0000-4000-8000-000000134c01', 'x', 50, 'b0000000-0000-4000-8000-000000134a01', 'a0000000-0000-4000-8000-000000134b01')$q$, 'CD137');
select pg_temp.expect_error($q$select * from private.ai_add_note('a0000000-0000-4000-8000-000000134c01', 'x', 50, 'a0000000-0000-4000-8000-000000134a01', 'b0000000-0000-4000-8000-000000134b01')$q$, 'CD137');
select pg_temp.expect_error($q$select * from private.ai_add_note('a0000000-0000-4000-8000-000000134c01', 'x', 0, 'a0000000-0000-4000-8000-000000134a01', 'a0000000-0000-4000-8000-000000134b01')$q$, '22023');
select pg_temp.expect_error($q$select * from private.ai_add_note('a0000000-0000-4000-8000-000000134c01', '', 50, 'a0000000-0000-4000-8000-000000134a01', 'a0000000-0000-4000-8000-000000134b01')$q$, '23514');
select pg_temp.expect_error($q$select * from private.ai_add_note('a0000000-0000-4000-8000-000000134c01', repeat('x', 1001), 50, 'a0000000-0000-4000-8000-000000134a01', 'a0000000-0000-4000-8000-000000134b01')$q$, '23514');
-- not an AI run: a person's backend or a plain worker may not call it
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error($q$select * from private.ai_add_note('a0000000-0000-4000-8000-000000134c01', 'x', 50, 'a0000000-0000-4000-8000-000000134a01', 'a0000000-0000-4000-8000-000000134b01')$q$, '42501');
reset role;
set local role app_api;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select pg_temp.expect_error($q$select * from private.ai_add_note('a0000000-0000-4000-8000-000000134c01', 'x', 50, 'a0000000-0000-4000-8000-000000134a01', 'a0000000-0000-4000-8000-000000134b01')$q$, '42501');

-- 4. No role writes the table by hand; the shop wall holds -----------------------------------------------------------------------------------------------
select pg_temp.expect_error($q$insert into public.ai_notes (shop_id, conversation_id, agent_id, run_id, text) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000134c01', 'a0000000-0000-4000-8000-000000134a01', 'a0000000-0000-4000-8000-000000134b01', 'by hand')$q$, '42501');
select pg_temp.expect_error($q$update public.ai_notes set text = 'changed'$q$, '42501');
select pg_temp.expect_error($q$delete from public.ai_notes$q$, '42501');
do $$
begin
  if (select count(*) from public.ai_notes) <> 3 then raise exception 'shop A must see exactly its 3 notes'; end if;
end $$;
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$
begin
  if (select count(*) from public.ai_notes) <> 0 then raise exception 'shop B must see none of the notes of shop A'; end if;
end $$;
reset role;

-- 5. The worker may read and delete only inside a privacy request -------------------------------------------------------------------------------------------
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
do $$
begin
  if (select count(*) from public.ai_notes) <> 0 then raise exception 'the worker must see no notes outside a privacy request'; end if;
end $$;
select set_config('app.privacy_request', 'on', true);
do $$
declare n integer;
begin
  if (select count(*) from public.ai_notes) <> 3 then raise exception 'inside a privacy request the worker must see the 3 notes'; end if;
  delete from public.ai_notes n using public.conversations c where n.shop_id = c.shop_id and n.conversation_id = c.id and c.customer_id = 'a0000000-0000-4000-8000-000000134d02';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'the erase of customer 2 must delete exactly 1 note, got %', n; end if;
end $$;
reset role;

rollback;
