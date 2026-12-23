-- Phase 138 (old name 39B part 9): checks for migration 20261219120000_ai_count_correct.sql (the assistant corrects a stock count inside a limit).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/ai_count_correct.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Rows are seeded as the superuser with triggers off (session_replication_role = replica).
-- SQLSTATE: 42501 not an AI run or no right, CD138 agent or run of another shop, CD139 variant archived, CD140 change above the limit, CD141 below reserved, CD142 tracked variant, P0002 no such variant, 22023 bad limit or count, 23514 fraction or note.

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

-- Seed. Shop A: a piece variant v1 (stock 20, reserved 5), a kilogram variant v2 (stock 2.5), an archived variant v3, a serial-tracked variant v4, a piece variant v5 without a level row. Shop B: one variant.
set local session_replication_role = replica;
insert into public.ai_agents (id, scope_type, shop_id, kind, status, autonomy_level) values
  ('a0000000-0000-4000-8000-000000138a01', 'shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'active', 2),
  ('b0000000-0000-4000-8000-000000138a01', 'shop', current_setting('test.shop_b')::uuid, 'merchant_assistant', 'active', 2)
on conflict (shop_id, kind) do update set status = 'active';
insert into public.ai_agent_runs (id, agent_id, scope_type, shop_id, agent_kind, trigger_type, status, end_reason, ended_at) values
  ('a0000000-0000-4000-8000-000000138b01', (select id from public.ai_agents where shop_id = current_setting('test.shop_a')::uuid and kind = 'merchant_assistant'), 'shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'merchant_message', 'succeeded', 'done', now()),
  ('a0000000-0000-4000-8000-000000138b02', (select id from public.ai_agents where shop_id = current_setting('test.shop_a')::uuid and kind = 'merchant_assistant'), 'shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'merchant_message', 'succeeded', 'done', now()),
  ('b0000000-0000-4000-8000-000000138b01', (select id from public.ai_agents where shop_id = current_setting('test.shop_b')::uuid and kind = 'merchant_assistant'), 'shop', current_setting('test.shop_b')::uuid, 'merchant_assistant', 'merchant_message', 'succeeded', 'done', now());
set local session_replication_role = origin;
select set_config('app.actor_type', 'user', true); -- only a person may create products
insert into public.products (id, shop_id, name) values
  ('a0000000-0000-4000-8000-000000138f01', current_setting('test.shop_a')::uuid, 'Product A'),
  ('b0000000-0000-4000-8000-000000138f01', current_setting('test.shop_b')::uuid, 'Product B');
insert into public.product_variants (id, shop_id, product_id, name, price_minor, unit_code, status, tracking) values
  ('a0000000-0000-4000-8000-000000138001', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000138f01', 'v1', 100, 'piece', 'active', 'none'),
  ('a0000000-0000-4000-8000-000000138002', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000138f01', 'v2', 100, 'kg', 'active', 'none'),
  ('a0000000-0000-4000-8000-000000138003', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000138f01', 'v3', 100, 'piece', 'archived', 'none'),
  ('a0000000-0000-4000-8000-000000138004', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000138f01', 'v4', 100, 'piece', 'active', 'serial'),
  ('a0000000-0000-4000-8000-000000138005', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000138f01', 'v5', 100, 'piece', 'active', 'none'),
  ('b0000000-0000-4000-8000-000000138901', current_setting('test.shop_b')::uuid, 'b0000000-0000-4000-8000-000000138f01', 'vb', 100, 'piece', 'active', 'none');
insert into public.inventory_levels (shop_id, variant_id, on_hand, reserved) values
  (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000138001', 20, 5),
  (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000138002', 2.5, 0),
  (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000138003', 4, 0),
  (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000138004', 4, 0);

-- 1. A correction within the limit: stock set, ONE ledger row (adjustment, source ai, note), nothing else changes ----------------------------------------------
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'ai', true);
do $$
declare
  r record;
  r2 record;
begin
  select * into r from private.ai_count_correct('a0000000-0000-4000-8000-000000138001', 17, 'Shelf count.', 10, 'a0000000-0000-4000-8000-000000138a01', 'a0000000-0000-4000-8000-000000138b01');
  if not r.created or r.delta <> -3 or r.on_hand_after <> 17 or r.movement_id is null then raise exception 'the first correction must apply: %', r; end if;
  select * into r2 from private.ai_count_correct('a0000000-0000-4000-8000-000000138001', 17, 'Shelf count.', 10, 'a0000000-0000-4000-8000-000000138a01', 'a0000000-0000-4000-8000-000000138b01');
  if r2.created or r2.movement_id <> r.movement_id then raise exception 'a repeat of the same run must return the same correction: %', r2; end if;
end $$;
reset role;
do $$
begin
  if not exists (select 1 from public.inventory_levels l where l.variant_id = 'a0000000-0000-4000-8000-000000138001' and l.on_hand = 17 and l.reserved = 5) then raise exception 'on hand must be 17 and reserved still 5'; end if;
  if (select count(*) from public.inventory_movements m where m.variant_id = 'a0000000-0000-4000-8000-000000138001') <> 1 then raise exception 'exactly one ledger row expected'; end if;
  if not exists (select 1 from public.inventory_movements m where m.variant_id = 'a0000000-0000-4000-8000-000000138001' and m.reason = 'adjustment' and m.source = 'ai' and m.delta_on_hand = -3 and m.delta_reserved = 0 and m.on_hand_after = 17 and m.reserved_after = 5 and m.note = 'Shelf count.' and m.actor_id is null and m.idempotency_key = 'ai_count:a0000000-0000-4000-8000-000000138b01:a0000000-0000-4000-8000-000000138001') then raise exception 'the ledger row is wrong'; end if;
  if (select count(*) from public.stock_reservations) <> 0 then raise exception 'reservations must not be touched'; end if;
end $$;

-- 2. A count equal to the stock records nothing; a fraction on a kilogram variant works; a missing level row is created --------------------------------------------
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'ai', true);
do $$
declare r record;
begin
  select * into r from private.ai_count_correct('a0000000-0000-4000-8000-000000138001', 17, 'Same again.', 10, 'a0000000-0000-4000-8000-000000138a01', 'a0000000-0000-4000-8000-000000138b02');
  if r.created or r.movement_id is not null or r.delta <> 0 then raise exception 'a count equal to the stock must record nothing: %', r; end if;
  select * into r from private.ai_count_correct('a0000000-0000-4000-8000-000000138002', 4.25, 'Weighed.', 10, 'a0000000-0000-4000-8000-000000138a01', 'a0000000-0000-4000-8000-000000138b01');
  if not r.created or r.delta <> 1.75 or r.on_hand_after <> 4.25 then raise exception 'a fraction on a kilogram variant must apply: %', r; end if;
  select * into r from private.ai_count_correct('a0000000-0000-4000-8000-000000138005', 6, 'First count.', 10, 'a0000000-0000-4000-8000-000000138a01', 'a0000000-0000-4000-8000-000000138b01');
  if not r.created or r.delta <> 6 or r.on_hand_after <> 6 then raise exception 'a first count creates the level: %', r; end if;
end $$;

-- 3. Refusals: the limit, reserved, whole units, archived, tracked, wrong shop, bad input, not an AI run -------------------------------------------------------------
select pg_temp.expect_error($q$select * from private.ai_count_correct('a0000000-0000-4000-8000-000000138001', 40, 'Too big up.', 10, 'a0000000-0000-4000-8000-000000138a01', 'a0000000-0000-4000-8000-000000138b02')$q$, 'CD140');
select pg_temp.expect_error($q$select * from private.ai_count_correct('a0000000-0000-4000-8000-000000138001', 6, 'Too big down, and below reserved.', 10, 'a0000000-0000-4000-8000-000000138a01', 'a0000000-0000-4000-8000-000000138b02')$q$, 'CD140');
select pg_temp.expect_error($q$select * from private.ai_count_correct('a0000000-0000-4000-8000-000000138001', 4, 'Below reserved.', 20, 'a0000000-0000-4000-8000-000000138a01', 'a0000000-0000-4000-8000-000000138b02')$q$, 'CD141');
select pg_temp.expect_error($q$select * from private.ai_count_correct('a0000000-0000-4000-8000-000000138001', 17.5, 'A half piece.', 10, 'a0000000-0000-4000-8000-000000138a01', 'a0000000-0000-4000-8000-000000138b02')$q$, '23514');
select pg_temp.expect_error($q$select * from private.ai_count_correct('a0000000-0000-4000-8000-000000138003', 5, 'Archived.', 10, 'a0000000-0000-4000-8000-000000138a01', 'a0000000-0000-4000-8000-000000138b02')$q$, 'CD139');
select pg_temp.expect_error($q$select * from private.ai_count_correct('a0000000-0000-4000-8000-000000138004', 5, 'Serial.', 10, 'a0000000-0000-4000-8000-000000138a01', 'a0000000-0000-4000-8000-000000138b02')$q$, 'CD142');
select pg_temp.expect_error($q$select * from private.ai_count_correct('b0000000-0000-4000-8000-000000138901', 5, 'Other shop.', 10, 'a0000000-0000-4000-8000-000000138a01', 'a0000000-0000-4000-8000-000000138b02')$q$, 'P0002');
select pg_temp.expect_error($q$select * from private.ai_count_correct('a0000000-0000-4000-8000-000000138001', 5, 'x', 10, 'b0000000-0000-4000-8000-000000138a01', 'a0000000-0000-4000-8000-000000138b02')$q$, 'CD137');
select pg_temp.expect_error($q$select * from private.ai_count_correct('a0000000-0000-4000-8000-000000138001', 5, 'x', 10, 'a0000000-0000-4000-8000-000000138a01', 'b0000000-0000-4000-8000-000000138b01')$q$, 'CD137');
select pg_temp.expect_error($q$select * from private.ai_count_correct('a0000000-0000-4000-8000-000000138001', 5, 'x', 0, 'a0000000-0000-4000-8000-000000138a01', 'a0000000-0000-4000-8000-000000138b02')$q$, '22023');
select pg_temp.expect_error($q$select * from private.ai_count_correct('a0000000-0000-4000-8000-000000138001', -1, 'x', 10, 'a0000000-0000-4000-8000-000000138a01', 'a0000000-0000-4000-8000-000000138b02')$q$, '22023');
select pg_temp.expect_error($q$select * from private.ai_count_correct('a0000000-0000-4000-8000-000000138001', 1000000001, 'x', 10, 'a0000000-0000-4000-8000-000000138a01', 'a0000000-0000-4000-8000-000000138b02')$q$, '22023');
select pg_temp.expect_error($q$select * from private.ai_count_correct('a0000000-0000-4000-8000-000000138001', 15, '', 10, 'a0000000-0000-4000-8000-000000138a01', 'a0000000-0000-4000-8000-000000138b02')$q$, '23514');
select pg_temp.expect_error($q$select * from private.ai_count_correct('a0000000-0000-4000-8000-000000138001', 15, repeat('x', 201), 10, 'a0000000-0000-4000-8000-000000138a01', 'a0000000-0000-4000-8000-000000138b02')$q$, '23514');
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error($q$select * from private.ai_count_correct('a0000000-0000-4000-8000-000000138001', 15, 'x', 10, 'a0000000-0000-4000-8000-000000138a01', 'a0000000-0000-4000-8000-000000138b02')$q$, '42501');
reset role;
set local role app_api;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select pg_temp.expect_error($q$select * from private.ai_count_correct('a0000000-0000-4000-8000-000000138001', 15, 'x', 10, 'a0000000-0000-4000-8000-000000138a01', 'a0000000-0000-4000-8000-000000138b02')$q$, '42501');
reset role;
do $$
begin
  if (select on_hand from public.inventory_levels where variant_id = 'a0000000-0000-4000-8000-000000138001') <> 17 then raise exception 'a refused call must not change the stock'; end if;
  if (select count(*) from public.inventory_movements) <> 3 then raise exception 'only the three applied corrections have ledger rows'; end if;
end $$;

rollback;
