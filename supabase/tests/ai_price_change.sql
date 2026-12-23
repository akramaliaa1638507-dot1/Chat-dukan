-- Phase 144 (first approval tool): checks for migration 20261221120000_ai_price_change.sql (the assistant changes a price only through an approved proposal).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/ai_price_change.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Rows are seeded as the superuser with triggers off (session_replication_role = replica).
-- SQLSTATE: 42501 not an AI run or no right, CD144 agent or run of another shop, CD137 agent or run of another shop, CD139 variant archived, CD145 not an approved price proposal, P0002 no such variant, 22023 bad approved input.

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
  ('a0000000-0000-4000-8000-000000144a01', 'shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'active', 2),
  ('b0000000-0000-4000-8000-000000144a01', 'shop', current_setting('test.shop_b')::uuid, 'merchant_assistant', 'active', 2)
on conflict (shop_id, kind) do update set status = 'active';
insert into public.ai_agent_runs (id, agent_id, scope_type, shop_id, agent_kind, trigger_type, status, end_reason, ended_at) values
  ('a0000000-0000-4000-8000-000000144b01', (select id from public.ai_agents where shop_id = current_setting('test.shop_a')::uuid and kind = 'merchant_assistant'), 'shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'merchant_message', 'succeeded', 'done', now()),
  ('a0000000-0000-4000-8000-000000144b02', (select id from public.ai_agents where shop_id = current_setting('test.shop_a')::uuid and kind = 'merchant_assistant'), 'shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'merchant_message', 'succeeded', 'done', now()),
  ('b0000000-0000-4000-8000-000000144b01', (select id from public.ai_agents where shop_id = current_setting('test.shop_b')::uuid and kind = 'merchant_assistant'), 'shop', current_setting('test.shop_b')::uuid, 'merchant_assistant', 'merchant_message', 'succeeded', 'done', now());
set local session_replication_role = origin;
select set_config('app.actor_type', 'user', true); -- only a person may create products
insert into public.products (id, shop_id, name) values
  ('a0000000-0000-4000-8000-000000144f01', current_setting('test.shop_a')::uuid, 'Product A'),
  ('b0000000-0000-4000-8000-000000144f01', current_setting('test.shop_b')::uuid, 'Product B');
insert into public.product_variants (id, shop_id, product_id, name, price_minor, unit_code, status, tracking) values
  ('a0000000-0000-4000-8000-000000144001', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000144f01', 'v1', 100, 'piece', 'active', 'none'),
  ('a0000000-0000-4000-8000-000000144002', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000144f01', 'v2', 100, 'kg', 'active', 'none'),
  ('a0000000-0000-4000-8000-000000144003', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000144f01', 'v3', 100, 'piece', 'archived', 'none'),
  ('a0000000-0000-4000-8000-000000144004', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000144f01', 'v4', 100, 'piece', 'active', 'serial'),
  ('a0000000-0000-4000-8000-000000144005', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000144f01', 'v5', 100, 'piece', 'active', 'none'),
  ('b0000000-0000-4000-8000-000000144901', current_setting('test.shop_b')::uuid, 'b0000000-0000-4000-8000-000000144f01', 'vb', 100, 'piece', 'active', 'none');
insert into public.inventory_levels (shop_id, variant_id, on_hand, reserved) values
  (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000144001', 20, 5),
  (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000144002', 2.5, 0),
  (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000144003', 4, 0),
  (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000144004', 4, 0);

-- Proposals, seeded as the superuser with triggers off: nine in shop A (1 executing and fine, 2 only approved, 3 another tool, 4 another run, 5 archived variant, 6 price 0, 7 a variant of shop B, 8 same price as now, 9 a price that is text) and one in shop B.
set local session_replication_role = replica;
insert into public.ai_action_proposals (id, shop_id, agent_id, run_id, tool_key, input, summary, status, decided_by, decided_at) values
  ('a0000000-0000-4000-8000-000000144701', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01', 'catalog.price_change', '{"variant_id": "a0000000-0000-4000-8000-000000144001", "new_price_minor": 250}'::jsonb, 'Change a price', 'executing', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0123', null),
  ('a0000000-0000-4000-8000-000000144702', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01', 'catalog.price_change', '{"variant_id": "a0000000-0000-4000-8000-000000144001", "new_price_minor": 260}'::jsonb, 'Change a price', 'approved', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0123', now()),
  ('a0000000-0000-4000-8000-000000144703', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01', 'catalog.other_tool', '{"variant_id": "a0000000-0000-4000-8000-000000144001", "new_price_minor": 270}'::jsonb, 'Change a price', 'executing', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0123', null),
  ('a0000000-0000-4000-8000-000000144704', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b02', 'catalog.price_change', '{"variant_id": "a0000000-0000-4000-8000-000000144001", "new_price_minor": 280}'::jsonb, 'Change a price', 'executing', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0123', null),
  ('a0000000-0000-4000-8000-000000144705', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01', 'catalog.price_change', '{"variant_id": "a0000000-0000-4000-8000-000000144003", "new_price_minor": 300}'::jsonb, 'Change a price', 'executing', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0123', null),
  ('a0000000-0000-4000-8000-000000144706', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01', 'catalog.price_change', '{"variant_id": "a0000000-0000-4000-8000-000000144001", "new_price_minor": 0}'::jsonb, 'Change a price', 'executing', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0123', null),
  ('a0000000-0000-4000-8000-000000144707', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01', 'catalog.price_change', '{"variant_id": "b0000000-0000-4000-8000-000000144901", "new_price_minor": 300}'::jsonb, 'Change a price', 'executing', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0123', null),
  ('a0000000-0000-4000-8000-000000144708', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01', 'catalog.price_change', '{"variant_id": "a0000000-0000-4000-8000-000000144005", "new_price_minor": 100}'::jsonb, 'Change a price', 'executing', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0123', null),
  ('a0000000-0000-4000-8000-000000144709', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01', 'catalog.price_change', '{"variant_id": "a0000000-0000-4000-8000-000000144001", "new_price_minor": "abc"}'::jsonb, 'Change a price', 'executing', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0123', null),
  ('b0000000-0000-4000-8000-000000144701', current_setting('test.shop_b')::uuid, 'b0000000-0000-4000-8000-000000144a01', 'b0000000-0000-4000-8000-000000144b01', 'catalog.price_change', '{"variant_id": "b0000000-0000-4000-8000-000000144901", "new_price_minor": 400}'::jsonb, 'Change a price', 'executing', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0123', null);
set local session_replication_role = origin;

-- 1. The approved price is applied: price changed, ONE audit row (actor ai, the approver, old and new price, the key); a repeat changes nothing ------------------
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'ai', true);
do $$
declare r record;
begin
  select * into r from private.ai_apply_price_change('proposal:a0000000-0000-4000-8000-000000144701', 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01');
  if not r.changed or r.old_price_minor <> 100 or r.new_price_minor <> 250 or r.variant_id <> 'a0000000-0000-4000-8000-000000144001' then raise exception 'the first call must change 100 to 250: %', r; end if;
  select * into r from private.ai_apply_price_change('proposal:a0000000-0000-4000-8000-000000144701', 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01');
  if r.changed or r.old_price_minor <> 100 or r.new_price_minor <> 250 then raise exception 'a repeat must return the change that was made: %', r; end if;
end $$;
reset role;
do $$
begin
  if (select price_minor from public.product_variants where id = 'a0000000-0000-4000-8000-000000144001') <> 250 then raise exception 'the price must be 250'; end if;
  if (select count(*) from public.audit_logs where action = 'ai.catalog.price_change') <> 1 then raise exception 'exactly one audit row expected'; end if;
  if not exists (select 1 from public.audit_logs a where a.action = 'ai.catalog.price_change' and a.actor_type = 'ai' and a.actor_id = 'a0000000-0000-4000-8000-000000144a01' and a.agent_run_id = 'a0000000-0000-4000-8000-000000144b01' and a.approved_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0123' and a.entity_type = 'product_variant' and a.entity_id = 'a0000000-0000-4000-8000-000000144001' and a.before = '{"price_minor": 100}'::jsonb and a.after = '{"price_minor": 250}'::jsonb and a.request_id = 'proposal:a0000000-0000-4000-8000-000000144701') then raise exception 'the audit row is wrong'; end if;
end $$;

-- 2. A price equal to the current one changes nothing and writes nothing ---------------------------------------------------------------------------------
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'ai', true);
do $$
declare r record;
begin
  select * into r from private.ai_apply_price_change('proposal:a0000000-0000-4000-8000-000000144708', 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01');
  if r.changed or r.old_price_minor <> 100 or r.new_price_minor <> 100 then raise exception 'the same price must change nothing: %', r; end if;
end $$;

-- 3. Refusals: the call must be the execution of an approved price proposal of this shop, agent and run -----------------------------------------------------------
select pg_temp.expect_error($q$select * from private.ai_apply_price_change('proposal:not-a-uuid', 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01')$q$, 'CD145');
select pg_temp.expect_error($q$select * from private.ai_apply_price_change('run:1', 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01')$q$, 'CD145');
select pg_temp.expect_error($q$select * from private.ai_apply_price_change('proposal:ffffffff-ffff-4fff-8fff-ffffffffffff', 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01')$q$, 'CD145');
select pg_temp.expect_error($q$select * from private.ai_apply_price_change('proposal:a0000000-0000-4000-8000-000000144702', 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01')$q$, 'CD145');
select pg_temp.expect_error($q$select * from private.ai_apply_price_change('proposal:a0000000-0000-4000-8000-000000144703', 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01')$q$, 'CD145');
select pg_temp.expect_error($q$select * from private.ai_apply_price_change('proposal:a0000000-0000-4000-8000-000000144704', 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01')$q$, 'CD145');
select pg_temp.expect_error($q$select * from private.ai_apply_price_change('proposal:b0000000-0000-4000-8000-000000144701', 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01')$q$, 'CD145');
select pg_temp.expect_error($q$select * from private.ai_apply_price_change('proposal:a0000000-0000-4000-8000-000000144705', 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01')$q$, 'CD139');
select pg_temp.expect_error($q$select * from private.ai_apply_price_change('proposal:a0000000-0000-4000-8000-000000144706', 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01')$q$, '22023');
select pg_temp.expect_error($q$select * from private.ai_apply_price_change('proposal:a0000000-0000-4000-8000-000000144709', 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01')$q$, '22023');
select pg_temp.expect_error($q$select * from private.ai_apply_price_change('proposal:a0000000-0000-4000-8000-000000144707', 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01')$q$, 'P0002');
select pg_temp.expect_error($q$select * from private.ai_apply_price_change('proposal:a0000000-0000-4000-8000-000000144701', 'b0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01')$q$, 'CD137');
select pg_temp.expect_error($q$select * from private.ai_apply_price_change('proposal:a0000000-0000-4000-8000-000000144701', 'a0000000-0000-4000-8000-000000144a01', 'b0000000-0000-4000-8000-000000144b01')$q$, 'CD137');
select pg_temp.expect_error($q$select * from private.ai_apply_price_change(null, 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01')$q$, 'CD145');
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error($q$select * from private.ai_apply_price_change('proposal:a0000000-0000-4000-8000-000000144701', 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01')$q$, '42501');
reset role;
set local role app_api;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select pg_temp.expect_error($q$select * from private.ai_apply_price_change('proposal:a0000000-0000-4000-8000-000000144701', 'a0000000-0000-4000-8000-000000144a01', 'a0000000-0000-4000-8000-000000144b01')$q$, '42501');
reset role;
do $$
begin
  if (select price_minor from public.product_variants where id = 'a0000000-0000-4000-8000-000000144001') <> 250 then raise exception 'a refused call must not change a price'; end if;
  if (select price_minor from public.product_variants where id = 'a0000000-0000-4000-8000-000000144003') <> 100 then raise exception 'the archived variant must keep its price'; end if;
  if (select count(*) from public.audit_logs where action = 'ai.catalog.price_change') <> 1 then raise exception 'refused calls must write no audit row'; end if;
end $$;

rollback;
