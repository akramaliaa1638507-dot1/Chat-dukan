-- Phase 124 (old name 39A part 4a): checks for migration 20261215120000_ai_recommendation_decisions.sql (a person dismisses or converts a refund recommendation).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/ai_recommendation_decisions.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Rows are seeded as the superuser with triggers off (session_replication_role = replica).
-- SQLSTATE: 42501 no column right or no table right, CD138 frozen column, CD139 move not allowed, CD140 not a person with refunds.approve, CD141 refund does not fit.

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
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0124', 'authenticated', 'authenticated', 'a124@example.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0124', 'authenticated', 'authenticated', 'b124@example.test'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccc0124', 'authenticated', 'authenticated', 'r124@example.test');
insert into public.profiles (user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0124'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0124'), ('cccccccc-cccc-4ccc-8ccc-cccccccc0124');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0124', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0124', 'Shop A', 'shop-a-test124', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0124', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0124', 'Shop B', 'shop-b-test124', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;
-- a rider in shop A: an active member who holds neither refunds.approve nor payments.read
insert into public.memberships (shop_id, user_id, role_id)
select current_setting('test.shop_a')::uuid, 'cccccccc-cccc-4ccc-8ccc-cccccccc0124'::uuid, r.id from public.roles r where r.key = 'rider' and r.shop_id is null;

-- Seed (superuser, triggers off). Shop A: three confirmed payments (p1, p2, p3 of 5000) with one open recommendation each; refunds: rf1 (merchant, on p1), rf2 (ai, on p2), rf3 (merchant, on p3).
-- Shop B: one payment with one open recommendation (must stay out of reach of shop A).
set local session_replication_role = replica;
insert into public.ai_agents (id, scope_type, shop_id, kind, status, autonomy_level) values
  ('a0000000-0000-4000-8000-000000124a01', 'shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'active', 1),
  ('b0000000-0000-4000-8000-000000124a01', 'shop', current_setting('test.shop_b')::uuid, 'merchant_assistant', 'active', 1)
on conflict (shop_id, kind) do update set status = 'active';
insert into public.ai_agent_runs (id, agent_id, scope_type, shop_id, agent_kind, trigger_type, status, end_reason, ended_at) values
  ('a0000000-0000-4000-8000-000000124b01', (select id from public.ai_agents where shop_id = current_setting('test.shop_a')::uuid and kind = 'merchant_assistant'), 'shop', current_setting('test.shop_a')::uuid, 'merchant_assistant', 'merchant_message', 'succeeded', 'done', now()),
  ('b0000000-0000-4000-8000-000000124b01', (select id from public.ai_agents where shop_id = current_setting('test.shop_b')::uuid and kind = 'merchant_assistant'), 'shop', current_setting('test.shop_b')::uuid, 'merchant_assistant', 'merchant_message', 'succeeded', 'done', now());
insert into public.orders (id, shop_id, order_number, customer_id, status, cancel_reason, currency, subtotal_minor, total_minor, placed_by_type, idempotency_key) values
  ('a0000000-0000-4000-8000-000000124a11', current_setting('test.shop_a')::uuid, 1, 'a0000000-0000-4000-8000-000000124c01', 'cancelled', 'fixture cancellation', 'PKR', 5000, 5000, 'merchant', 'idem-a-124-01'),
  ('a0000000-0000-4000-8000-000000124a12', current_setting('test.shop_a')::uuid, 2, 'a0000000-0000-4000-8000-000000124c01', 'cancelled', 'fixture cancellation', 'PKR', 5000, 5000, 'merchant', 'idem-a-124-02'),
  ('a0000000-0000-4000-8000-000000124a13', current_setting('test.shop_a')::uuid, 3, 'a0000000-0000-4000-8000-000000124c02', 'cancelled', 'fixture cancellation', 'PKR', 5000, 5000, 'merchant', 'idem-a-124-03'),
  ('b0000000-0000-4000-8000-000000124a11', current_setting('test.shop_b')::uuid, 1, 'b0000000-0000-4000-8000-000000124c01', 'cancelled', 'fixture cancellation', 'PKR', 7000, 7000, 'merchant', 'idem-b-124-01');
insert into public.payments (id, shop_id, order_id, method_key, amount_minor, currency, status, verification_level, refunded_minor, confirmed_at, idempotency_key) values
  ('a0000000-0000-4000-8000-000000124f01', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000124a11', 'cod', 5000, 'PKR', 'confirmed', 'merchant_confirmed', 0, now(), 'pay-idem-12401'),
  ('a0000000-0000-4000-8000-000000124f02', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000124a12', 'cod', 5000, 'PKR', 'confirmed', 'merchant_confirmed', 0, now(), 'pay-idem-12402'),
  ('a0000000-0000-4000-8000-000000124f03', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000124a13', 'cod', 5000, 'PKR', 'confirmed', 'merchant_confirmed', 0, now(), 'pay-idem-12403'),
  ('b0000000-0000-4000-8000-000000124f01', current_setting('test.shop_b')::uuid, 'b0000000-0000-4000-8000-000000124a11', 'cod', 7000, 'PKR', 'confirmed', 'merchant_confirmed', 0, now(), 'pay-idem-12404');
insert into public.refunds (id, shop_id, payment_id, order_id, amount_minor, currency, status, mode, reason_code, requested_by_type, requested_by, idempotency_key) values
  ('a0000000-0000-4000-8000-000000124e01', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000124f01', 'a0000000-0000-4000-8000-000000124a11', 5000, 'PKR', 'requested', 'manual', 'order_cancelled_after_payment', 'merchant', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0124', 'ref-idem-12401'),
  ('a0000000-0000-4000-8000-000000124e02', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000124f02', 'a0000000-0000-4000-8000-000000124a12', 5000, 'PKR', 'requested', 'manual', 'order_cancelled_after_payment', 'ai', null, 'ref-idem-12402'),
  ('a0000000-0000-4000-8000-000000124e03', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000124f03', 'a0000000-0000-4000-8000-000000124a13', 5000, 'PKR', 'requested', 'manual', 'order_cancelled_after_payment', 'merchant', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0124', 'ref-idem-12403');
insert into public.ai_recommendations (id, shop_id, agent_id, run_id, kind, order_id, payment_id, currency, max_refundable_minor, suggested_amount_minor, reason_code, confidence, rationale) values
  ('a0000000-0000-4000-8000-000000124d01', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000124a01', 'a0000000-0000-4000-8000-000000124b01', 'refund', 'a0000000-0000-4000-8000-000000124a11', 'a0000000-0000-4000-8000-000000124f01', 'PKR', 5000, 5000, 'order_cancelled_after_payment', 'high', 'r1'),
  ('a0000000-0000-4000-8000-000000124d02', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000124a01', 'a0000000-0000-4000-8000-000000124b01', 'refund', 'a0000000-0000-4000-8000-000000124a12', 'a0000000-0000-4000-8000-000000124f02', 'PKR', 5000, 5000, 'order_cancelled_after_payment', 'medium', 'r2'),
  ('a0000000-0000-4000-8000-000000124d03', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000124a01', 'a0000000-0000-4000-8000-000000124b01', 'refund', 'a0000000-0000-4000-8000-000000124a13', 'a0000000-0000-4000-8000-000000124f03', 'PKR', 5000, 5000, 'order_cancelled_after_payment', 'low', 'r3'),
  ('b0000000-0000-4000-8000-000000124d01', current_setting('test.shop_b')::uuid, 'b0000000-0000-4000-8000-000000124a01', 'b0000000-0000-4000-8000-000000124b01', 'refund', 'b0000000-0000-4000-8000-000000124a11', 'b0000000-0000-4000-8000-000000124f01', 'PKR', 7000, 7000, 'order_cancelled_after_payment', 'high', 'rb');
set local session_replication_role = origin;

-- 1. The owner of shop A converts r1 with the merchant's refund request on the same payment ---------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0124', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
update public.ai_recommendations set status = 'converted', converted_to_id = 'a0000000-0000-4000-8000-000000124e01', decided_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0124'
  where id = 'a0000000-0000-4000-8000-000000124d01' and version = 1 and status = 'open';
do $$
declare
  r public.ai_recommendations%rowtype;
begin
  select * into r from public.ai_recommendations where id = 'a0000000-0000-4000-8000-000000124d01';
  if r.status <> 'converted' or r.version <> 2 or r.decided_at is null or r.decided_by <> 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0124' or r.converted_to_id <> 'a0000000-0000-4000-8000-000000124e01'
     or r.suggested_amount_minor <> 5000 or r.rationale <> 'r1' then
    raise exception 'the converted recommendation is wrong: %', r;
  end if;
end $$;
-- a converted recommendation is final
select pg_temp.expect_error($q$update public.ai_recommendations set status = 'dismissed', decided_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0124' where id = 'a0000000-0000-4000-8000-000000124d01'$q$, 'CD139');

-- 2. r2: a refund the AI opened, or one of another payment, does not fit; a dismissal does; then it is final ------------------------------------------------------
select pg_temp.expect_error($q$update public.ai_recommendations set status = 'converted', converted_to_id = 'a0000000-0000-4000-8000-000000124e02', decided_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0124' where id = 'a0000000-0000-4000-8000-000000124d02'$q$, 'CD141');
select pg_temp.expect_error($q$update public.ai_recommendations set status = 'converted', converted_to_id = 'a0000000-0000-4000-8000-000000124e03', decided_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0124' where id = 'a0000000-0000-4000-8000-000000124d02'$q$, 'CD141');
select pg_temp.expect_error($q$update public.ai_recommendations set status = 'converted', decided_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0124' where id = 'a0000000-0000-4000-8000-000000124d02'$q$, '23514');
select pg_temp.expect_error($q$update public.ai_recommendations set status = 'dismissed', converted_to_id = 'a0000000-0000-4000-8000-000000124e01', decided_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0124' where id = 'a0000000-0000-4000-8000-000000124d02'$q$, '23514');
update public.ai_recommendations set status = 'dismissed', status_reason = 'not_needed', decided_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0124' where id = 'a0000000-0000-4000-8000-000000124d02';
do $$
begin
  if not exists (select 1 from public.ai_recommendations where id = 'a0000000-0000-4000-8000-000000124d02' and status = 'dismissed' and status_reason = 'not_needed' and version = 2 and decided_at is not null and converted_to_id is null) then
    raise exception 'the dismissed recommendation is wrong';
  end if;
end $$;
select pg_temp.expect_error($q$update public.ai_recommendations set status = 'dismissed', decided_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0124' where id = 'a0000000-0000-4000-8000-000000124d02'$q$, 'CD139');
select pg_temp.expect_error($q$update public.ai_recommendations set status = 'open' where id = 'a0000000-0000-4000-8000-000000124d02'$q$, 'CD139');

-- 3. r3 stays open through every wrong try ---------------------------------------------------------------------------------------------------------------------
-- only the decision columns may be written at all (column rights): the amounts, the reason, the text and the version are closed
select pg_temp.expect_error($q$update public.ai_recommendations set suggested_amount_minor = 1 where id = 'a0000000-0000-4000-8000-000000124d03'$q$, '42501');
select pg_temp.expect_error($q$update public.ai_recommendations set rationale = 'x' where id = 'a0000000-0000-4000-8000-000000124d03'$q$, '42501');
select pg_temp.expect_error($q$update public.ai_recommendations set version = 9 where id = 'a0000000-0000-4000-8000-000000124d03'$q$, '42501');
select pg_temp.expect_error($q$delete from public.ai_recommendations where id = 'a0000000-0000-4000-8000-000000124d03'$q$, '42501');
-- a person decides as themselves
select pg_temp.expect_error($q$update public.ai_recommendations set status = 'dismissed', decided_by = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0124' where id = 'a0000000-0000-4000-8000-000000124d03'$q$, 'CD140');
select pg_temp.expect_error($q$update public.ai_recommendations set status = 'dismissed' where id = 'a0000000-0000-4000-8000-000000124d03'$q$, 'CD140');
-- the backend (system) never decides, even with the person's own row access
select set_config('app.actor_type', 'system', true);
select pg_temp.expect_error($q$update public.ai_recommendations set status = 'dismissed', decided_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0124' where id = 'a0000000-0000-4000-8000-000000124d03'$q$, 'CD140');
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$update public.ai_recommendations set status = 'dismissed', decided_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0124' where id = 'a0000000-0000-4000-8000-000000124d03'$q$, 'CD140');
select set_config('app.actor_type', 'user', true);
reset role;

-- 4. A rider (no refunds.approve), the owner of shop B and the worker cannot move r3 -----------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'cccccccc-cccc-4ccc-8ccc-cccccccc0124', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
do $$
declare
  n integer;
begin
  update public.ai_recommendations set status = 'dismissed', decided_by = 'cccccccc-cccc-4ccc-8ccc-cccccccc0124' where id = 'a0000000-0000-4000-8000-000000124d03';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'a rider must not reach a recommendation, updated % rows', n; end if;
end $$;
reset role;
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0124', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
select set_config('app.actor_type', 'user', true);
do $$
declare
  n integer;
begin
  update public.ai_recommendations set status = 'dismissed', decided_by = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0124' where id = 'a0000000-0000-4000-8000-000000124d03';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'shop B must not reach a recommendation of shop A, updated % rows', n; end if;
end $$;
reset role;
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$update public.ai_recommendations set status = 'dismissed' where id = 'a0000000-0000-4000-8000-000000124d03'$q$, '42501');
reset role;
do $$
begin
  if not exists (select 1 from public.ai_recommendations where id = 'a0000000-0000-4000-8000-000000124d03' and status = 'open' and version = 1 and decided_at is null) then
    raise exception 'r3 must still be open and untouched';
  end if;
  if not exists (select 1 from public.ai_recommendations where id = 'b0000000-0000-4000-8000-000000124d01' and status = 'open' and version = 1) then
    raise exception 'the recommendation of shop B must be untouched';
  end if;
end $$;

rollback;
