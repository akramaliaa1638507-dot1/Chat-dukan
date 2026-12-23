-- Phase 130 (old name 39B part 1): checks for migration 20261216120000_refund_one_open_ai_request.sql (one open AI refund request per payment).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/refund_ai_request_unique.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Rows are seeded as the superuser with triggers off (session_replication_role = replica).
-- SQLSTATE: 23505 unique violation.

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
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0130', 'authenticated', 'authenticated', 'a124@example.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0130', 'authenticated', 'authenticated', 'b124@example.test'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccc0130', 'authenticated', 'authenticated', 'r124@example.test');
insert into public.profiles (user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0130'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0130'), ('cccccccc-cccc-4ccc-8ccc-cccccccc0130');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0130', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0130', 'Shop A', 'shop-a-test124', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0130', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0130', 'Shop B', 'shop-b-test124', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;
-- a rider in shop A: an active member who holds neither refunds.approve nor payments.read
insert into public.memberships (shop_id, user_id, role_id)
select current_setting('test.shop_a')::uuid, 'cccccccc-cccc-4ccc-8ccc-cccccccc0130'::uuid, r.id from public.roles r where r.key = 'rider' and r.shop_id is null;

-- Seed (superuser, triggers off). Shop A: payments p1 and p2 (confirmed, 5000 each), orders o1 and o2.
set local session_replication_role = replica;
insert into public.orders (id, shop_id, order_number, customer_id, status, cancel_reason, currency, subtotal_minor, total_minor, placed_by_type, idempotency_key) values
  ('a0000000-0000-4000-8000-000000130a11', current_setting('test.shop_a')::uuid, 1, 'a0000000-0000-4000-8000-000000130c01', 'cancelled', 'fixture cancellation', 'PKR', 5000, 5000, 'merchant', 'idem-a-130-01'),
  ('a0000000-0000-4000-8000-000000130a12', current_setting('test.shop_a')::uuid, 2, 'a0000000-0000-4000-8000-000000130c01', 'cancelled', 'fixture cancellation', 'PKR', 5000, 5000, 'merchant', 'idem-a-130-02');
insert into public.payments (id, shop_id, order_id, method_key, amount_minor, currency, status, verification_level, refunded_minor, confirmed_at, idempotency_key) values
  ('a0000000-0000-4000-8000-000000130f01', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000130a11', 'cod', 5000, 'PKR', 'confirmed', 'merchant_confirmed', 0, now(), 'pay-idem-13001'),
  ('a0000000-0000-4000-8000-000000130f02', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000130a12', 'cod', 5000, 'PKR', 'confirmed', 'merchant_confirmed', 0, now(), 'pay-idem-13002');

-- 1. One open AI request for p1 is fine ------------------------------------------------------------------------------------------------------------------------
insert into public.refunds (id, shop_id, payment_id, order_id, amount_minor, currency, status, mode, reason_code, requested_by_type, requested_by, idempotency_key) values
  ('a0000000-0000-4000-8000-000000130e01', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000130f01', 'a0000000-0000-4000-8000-000000130a11', 5000, 'PKR', 'requested', 'manual', 'order_cancelled_after_payment', 'ai', null, 'refund_req:a0000000-0000-4000-8000-000000130f01');

-- 2. A second open AI request for the same payment is refused, even with another key and another amount -----------------------------------------------------
select pg_temp.expect_error($q$insert into public.refunds (id, shop_id, payment_id, order_id, amount_minor, currency, status, mode, reason_code, requested_by_type, requested_by, idempotency_key) values
  ('a0000000-0000-4000-8000-000000130e02', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000130f01', 'a0000000-0000-4000-8000-000000130a11', 1000, 'PKR', 'requested', 'manual', 'goodwill', 'ai', null, 'other-key-13002')$q$, '23505');

-- 3. A person may still open a request for the same payment (only the AI is limited), and the system too ---------------------------------------------------------
insert into public.refunds (id, shop_id, payment_id, order_id, amount_minor, currency, status, mode, reason_code, requested_by_type, requested_by, idempotency_key) values
  ('a0000000-0000-4000-8000-000000130e03', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000130f01', 'a0000000-0000-4000-8000-000000130a11', 1000, 'PKR', 'requested', 'manual', 'goodwill', 'merchant', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0130', 'merchant-key-13003'),
  ('a0000000-0000-4000-8000-000000130e04', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000130f01', 'a0000000-0000-4000-8000-000000130a11', 500, 'PKR', 'requested', 'manual', 'goodwill', 'system', null, 'system-key-13004');

-- 4. Another payment is not blocked by it -------------------------------------------------------------------------------------------------------------------------
insert into public.refunds (id, shop_id, payment_id, order_id, amount_minor, currency, status, mode, reason_code, requested_by_type, requested_by, idempotency_key) values
  ('a0000000-0000-4000-8000-000000130e05', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000130f02', 'a0000000-0000-4000-8000-000000130a12', 5000, 'PKR', 'requested', 'manual', 'order_cancelled_after_payment', 'ai', null, 'refund_req:a0000000-0000-4000-8000-000000130f02');

-- 5. Once the open AI request is decided (rejected here), a new AI request for the payment may be opened ---------------------------------------------------------
update public.refunds set status = 'rejected', status_reason = 'not needed', decided_at = now(), decided_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0130' where id = 'a0000000-0000-4000-8000-000000130e01';
insert into public.refunds (id, shop_id, payment_id, order_id, amount_minor, currency, status, mode, reason_code, requested_by_type, requested_by, idempotency_key) values
  ('a0000000-0000-4000-8000-000000130e06', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000130f01', 'a0000000-0000-4000-8000-000000130a11', 2000, 'PKR', 'requested', 'manual', 'goodwill', 'ai', null, 'ai-second-key-13006');
-- and then there is one open again: a third is refused
select pg_temp.expect_error($q$insert into public.refunds (id, shop_id, payment_id, order_id, amount_minor, currency, status, mode, reason_code, requested_by_type, requested_by, idempotency_key) values
  ('a0000000-0000-4000-8000-000000130e07', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000130f01', 'a0000000-0000-4000-8000-000000130a11', 100, 'PKR', 'requested', 'manual', 'goodwill', 'ai', null, 'ai-third-key-13007')$q$, '23505');

rollback;
