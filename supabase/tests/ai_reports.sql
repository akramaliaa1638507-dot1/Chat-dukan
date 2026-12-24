-- Phase 121 (old name 39A part 1): checks for migration 20261213120000_ai_reports.sql (the six read-only report functions of the merchant AI).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/ai_reports.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run. Rows are seeded as the superuser with triggers off
-- (session_replication_role = replica) because the walk of an order through its states is tested in orders.sql, payments.sql, refunds.sql and deliveries.sql.
-- SQLSTATE: 42501 no right or not an AI run, 22023 bad period.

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
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0121', 'authenticated', 'authenticated', 'a121@example.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0121', 'authenticated', 'authenticated', 'b121@example.test');
insert into public.profiles (user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0121'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0121');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0121', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0121', 'Shop A', 'shop-a-test121', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0121', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0121', 'Shop B', 'shop-b-test121', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- Seed (superuser, triggers off). Shop A: orders 5000 and 3000 completed, 2000 confirmed, one draft of 777 (not a sale), one old completed order of 9000 (400 days ago).
-- Shop B: one completed order of 9999.
set local session_replication_role = replica;
insert into public.orders (id, shop_id, order_number, customer_id, status, currency, subtotal_minor, total_minor, placed_by_type, idempotency_key, created_at) values
  ('a0000000-0000-4000-8000-000000121a01', current_setting('test.shop_a')::uuid, 1, 'a0000000-0000-4000-8000-000000121c01', 'completed', 'PKR', 5000, 5000, 'merchant', 'idem-a-121-01', now() - interval '2 days'),
  ('a0000000-0000-4000-8000-000000121a02', current_setting('test.shop_a')::uuid, 2, 'a0000000-0000-4000-8000-000000121c01', 'completed', 'PKR', 3000, 3000, 'merchant', 'idem-a-121-02', now() - interval '1 day'),
  ('a0000000-0000-4000-8000-000000121a03', current_setting('test.shop_a')::uuid, 3, 'a0000000-0000-4000-8000-000000121c01', 'confirmed', 'PKR', 2000, 2000, 'merchant', 'idem-a-121-03', now()),
  ('a0000000-0000-4000-8000-000000121a04', current_setting('test.shop_a')::uuid, 4, 'a0000000-0000-4000-8000-000000121c01', 'draft', 'PKR', 777, 777, 'merchant', 'idem-a-121-04', now()),
  ('a0000000-0000-4000-8000-000000121a05', current_setting('test.shop_a')::uuid, 5, 'a0000000-0000-4000-8000-000000121c01', 'completed', 'PKR', 9000, 9000, 'merchant', 'idem-a-121-05', now() - interval '400 days'),
  ('b0000000-0000-4000-8000-000000121a01', current_setting('test.shop_b')::uuid, 1, 'b0000000-0000-4000-8000-000000121c01', 'completed', 'PKR', 9999, 9999, 'merchant', 'idem-b-121-01', now());
insert into public.payments (id, shop_id, order_id, method_key, amount_minor, currency, status, verification_level, idempotency_key, created_at, confirmed_at, proof_received_at) values
('a0000000-0000-4000-8000-000000121f01', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000121a01', 'cod', 5000, 'PKR', 'confirmed', 'merchant_confirmed', 'pay-idem-12101', now() - interval '2 days', now(), null),
  ('a0000000-0000-4000-8000-000000121f02', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000121a02', 'manual_wallet', 3000, 'PKR', 'awaiting_review', 'none', 'pay-idem-12102', now() - interval '30 days', null, now() - interval '30 days'),
  ('a0000000-0000-4000-8000-000000121f03', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000121a03', 'cod', 2000, 'PKR', 'pending', 'none', 'pay-idem-12103', now(), null, null),
  ('b0000000-0000-4000-8000-000000121f01', current_setting('test.shop_b')::uuid, 'b0000000-0000-4000-8000-000000121a01', 'cod', 9999, 'PKR', 'confirmed', 'merchant_confirmed', 'pay-idem-12104', now(), now(), null);
insert into public.deliveries (id, shop_id, order_id, method, courier_key, status, requested_by_type, currency, cod_amount_minor, cod_collected_minor, cod_collected_at, attempts, idempotency_key, created_at, updated_at) values
  ('a0000000-0000-4000-8000-000000121d01', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000121a01', 'courier', 'tcs', 'delivered', 'system', 'PKR', 5000, 5000, now() - interval '1 day', 0, 'del-idem-12101', now() - interval '2 days', now() - interval '1 day'),
  ('a0000000-0000-4000-8000-000000121d02', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000121a02', 'courier', 'tcs', 'in_transit', 'system', 'PKR', 3000, null, null, 1, 'del-idem-12102', now() - interval '1 day', now()),
  ('b0000000-0000-4000-8000-000000121d01', current_setting('test.shop_b')::uuid, 'b0000000-0000-4000-8000-000000121a01', 'courier', 'tcs', 'in_transit', 'system', 'PKR', 9999, null, null, 0, 'del-idem-12105', now(), now());
insert into public.refunds (id, shop_id, payment_id, order_id, amount_minor, currency, status, mode, reason_code, requested_by_type, requested_by, idempotency_key, created_at) values
  ('a0000000-0000-4000-8000-000000121e01', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000121f01', 'a0000000-0000-4000-8000-000000121a01', 1000, 'PKR', 'requested', 'manual', 'item_damaged', 'merchant', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0121', 'ref-idem-12101', now());
insert into public.returns (id, shop_id, order_id, status, requested_by_type, requested_by, reason_code, idempotency_key, created_at) values
  ('a0000000-0000-4000-8000-000000121b01', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000121a01', 'requested', 'merchant', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0121', 'item_damaged', 'ret-idem-12101', now());
set local session_replication_role = origin;

-- 1. In an AI run of shop A the six reports answer for shop A only ----------------------------------------------------------------------------------
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'ai', true);

do $$
declare
  r record;
begin
  -- sales: the draft and the 400 day old order are out
  if (select array_agg(s.status || ':' || s.order_count || ':' || s.total_minor order by s.status) from private.ai_report_sales(30) s) is distinct from array['completed:2:8000', 'confirmed:1:2000'] then
    raise exception 'sales of shop A (30 days) are wrong: %', (select array_agg(s::text) from private.ai_report_sales(30) s);
  end if;
  if (select sum(s.order_count) from private.ai_report_sales(366) s) <> 3 then raise exception 'a 366 day report must not reach the 400 day old order or the draft'; end if;
  -- payments: the old waiting wallet payment is still listed (backlog), the confirmed cash payment is counted
  if (select count(*) from private.ai_report_payments(7) p where p.method_key = 'manual_wallet' and p.status = 'awaiting_review' and p.payment_count = 1) <> 1 then raise exception 'the review backlog is missing'; end if;
  if (select sum(p.payment_count) from private.ai_report_payments(7) p) <> 3 then raise exception 'payments of shop A are wrong'; end if;
  -- cash on delivery
  select * into r from private.ai_report_cod_cash() c where c.currency = 'PKR';
  if r.unsettled_count <> 1 or r.unsettled_collected_minor <> 5000 or r.on_the_way_count <> 1 or r.on_the_way_due_minor <> 3000 then raise exception 'cod cash is wrong: %', r; end if;
  -- refunds, returns, deliveries
  select * into r from private.ai_report_refunds(7);
  if r.status <> 'requested' or r.reason_code <> 'item_damaged' or r.refund_count <> 1 or r.amount_minor <> 1000 then raise exception 'refunds are wrong: %', r; end if;
  select * into r from private.ai_report_returns(7);
  if r.return_count <> 1 or r.reason_code <> 'item_damaged' then raise exception 'returns are wrong: %', r; end if;
  select * into r from private.ai_report_deliveries(7) d where d.status = 'delivered';
  if r.delivery_count <> 1 or r.avg_hours_to_delivered <> 24.0 then raise exception 'delivered stats are wrong: %', r; end if;
  select * into r from private.ai_report_deliveries(7) d where d.status = 'in_transit';
  if r.delivery_count <> 1 or r.failed_attempts <> 1 or r.oldest_open_created_at is null then raise exception 'open delivery stats are wrong: %', r; end if;
end $$;

-- 2. The shape of an answer: counts, sums and times only (no id, no name, no free text) ---------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.proname like 'ai\_report\_%' and p.proname <> 'ai_report_shop'
      and exists (select 1 from unnest(p.proargnames) as an(name) where an.name ~ '(^|_)(id|name|email|phone|address|reference|note|reason)$' and an.name <> 'reason_code')
  ) then
    raise exception 'a report function returns an identifying or free text column';
  end if;
end $$;
reset role;

-- 3. Shop B sees only shop B --------------------------------------------------------------------------------------------------------------------------
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_b'), true);
select set_config('app.actor_type', 'ai', true);
do $$
begin
  if (select sum(s.total_minor) from private.ai_report_sales(30) s) <> 9999 then raise exception 'shop B must see only its own order'; end if;
  if (select count(*) from private.ai_report_refunds(30)) <> 0 or (select count(*) from private.ai_report_returns(30)) <> 0 then raise exception 'shop B must not see the refunds or returns of shop A'; end if;
  if (select c.on_the_way_due_minor from private.ai_report_cod_cash() c) <> 9999 then raise exception 'shop B cod cash is wrong'; end if;
end $$;
reset role;

-- 4. Refusals: not an AI run, no shop, a bad period, the wrong roles --------------------------------------------------------------------------------------
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'system', true);
select pg_temp.expect_error('select * from private.ai_report_sales(30)', '42501');
select pg_temp.expect_error('select * from private.ai_report_cod_cash()', '42501');
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error('select * from private.ai_report_payments(30)', '42501');
select set_config('app.actor_type', 'ai', true);
select set_config('app.shop_id', '', true);
select pg_temp.expect_error('select * from private.ai_report_sales(30)', '42501');
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select pg_temp.expect_error('select * from private.ai_report_sales(0)', '22023');
select pg_temp.expect_error('select * from private.ai_report_refunds(367)', '22023');
select pg_temp.expect_error('select * from private.ai_report_sales(null)', '22023');
-- the guard helper is not callable by the worker directly
select pg_temp.expect_error('select private.ai_report_shop(30)', '42501');
reset role;

set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0121', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error('select * from private.ai_report_sales(30)', '42501');
select pg_temp.expect_error('select * from private.ai_report_deliveries(30)', '42501');
reset role;

rollback;
