-- Phase 111 (old name 38 part 2): checks for migration 20261210120000_refunds_returns.sql (refunds, returns, their triggers and the link to the payment).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/refunds.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run.
-- SQLSTATE refunds: CD102 opening, CD103 events append only, CD104 identity, CD105 finished, CD106 version, CD107 AI or unknown actor, CD108 invalid move,
-- CD109 permission, CD110 amount or payment rules, CD111 reason or decision by hand, CD100 payment changed for a refund by hand.
-- Returns: CD113 opening, CD115 identity, CD116 finished, CD117 version, CD118 AI or unknown actor, CD119 invalid move, CD120 permission, CD121 reason or
-- outcome, CD122 items. 23514 check, 23505 unique, 42501 no right.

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
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0111', 'authenticated', 'authenticated', 'a111@example.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0111', 'authenticated', 'authenticated', 'b111@example.test');
insert into public.profiles (user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0111'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0111');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0111', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0111', 'Shop A', 'shop-a-test111', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0111', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0111', 'Shop B', 'shop-b-test111', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- Shop A: three orders (5000 with one item of 2 x 2500, 3000, 2000). Orders 1 and 2 are walked to `completed`; order 3 stays `accepted`.
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0111', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
insert into public.customers (id, shop_id, display_name) values ('a0000000-0000-4000-8000-0000000111c4', current_setting('test.shop_a')::uuid, 'Ayesha');
insert into public.orders (id, shop_id, customer_id, currency, subtotal_minor, total_minor, placed_by_type, idempotency_key) values
  ('a0000000-0000-4000-8000-0000000111a1', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111c4', 'PKR', 5000, 5000, 'merchant', 'idem-a-111-01'),
  ('a0000000-0000-4000-8000-0000000111a2', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111c4', 'PKR', 3000, 3000, 'merchant', 'idem-a-111-02'),
  ('a0000000-0000-4000-8000-0000000111a3', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111c4', 'PKR', 2000, 2000, 'merchant', 'idem-a-111-03');
insert into public.order_items (id, shop_id, order_id, product_name_snapshot, unit_price_minor, quantity, line_total_minor)
values ('a0000000-0000-4000-8000-0000000111b1', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111a1', 'Shirt', 2500, 2, 5000);
update public.orders set status = 'awaiting_confirmation', version = 2;
update public.orders set status = 'accepted', version = 3;
-- payments: order 1 paid in cash (confirmed), order 2 still waiting
insert into public.payments (id, shop_id, order_id, method_key, amount_minor, currency, idempotency_key) values
  ('a0000000-0000-4000-8000-0000000111f1', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111a1', 'cod', 5000, 'PKR', 'pay-idem-1101'),
  ('a0000000-0000-4000-8000-0000000111f2', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111a2', 'cod', 3000, 'PKR', 'pay-idem-1102');
update public.payments set status = 'confirmed', verification_level = 'merchant_confirmed', version = 2 where id = 'a0000000-0000-4000-8000-0000000111f1';
update public.orders set status = 'confirmed', version = 4 where id in ('a0000000-0000-4000-8000-0000000111a1', 'a0000000-0000-4000-8000-0000000111a2');
update public.orders set status = 'fulfilling', version = 5 where id in ('a0000000-0000-4000-8000-0000000111a1', 'a0000000-0000-4000-8000-0000000111a2');
update public.orders set status = 'completed', version = 6 where id in ('a0000000-0000-4000-8000-0000000111a1', 'a0000000-0000-4000-8000-0000000111a2');
reset role;

-- 1. Opening a refund -------------------------------------------------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0111', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
insert into public.refunds (id, shop_id, payment_id, order_id, amount_minor, currency, mode, reason_code, requested_by_type, idempotency_key)
values ('a0000000-0000-4000-8000-0000000111e1', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111f1', 'a0000000-0000-4000-8000-0000000111a1', 1000, 'PKR', 'manual', 'item_damaged', 'merchant', 'ref-idem-1101');
do $$
declare r public.refunds;
begin
  select * into r from public.refunds where id = 'a0000000-0000-4000-8000-0000000111e1';
  if r.requested_by is distinct from 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0111'::uuid or r.status <> 'requested' or r.decided_at is not null then raise exception 'the trigger must record who requested; no decision yet'; end if;
  if (select count(*) from public.refund_events where refund_id = r.id and from_status is null and to_status = 'requested') <> 1 then raise exception 'one opening event expected'; end if;
end $$;
-- a payment that is not paid, more than the payment, a wrong currency, a wrong order, a provider refund for cash, a started decision, a zero amount, a repeated key
select pg_temp.expect_error($q$insert into public.refunds (shop_id, payment_id, order_id, amount_minor, currency, mode, reason_code, requested_by_type, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111f2', 'a0000000-0000-4000-8000-0000000111a2', 100, 'PKR', 'manual', 'other', 'merchant', 'ref-idem-1102')$q$, 'CD110');
select pg_temp.expect_error($q$insert into public.refunds (shop_id, payment_id, order_id, amount_minor, currency, mode, reason_code, requested_by_type, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111f1', 'a0000000-0000-4000-8000-0000000111a1', 5001, 'PKR', 'manual', 'other', 'merchant', 'ref-idem-1103')$q$, 'CD110');
select pg_temp.expect_error($q$insert into public.refunds (shop_id, payment_id, order_id, amount_minor, currency, mode, reason_code, requested_by_type, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111f1', 'a0000000-0000-4000-8000-0000000111a1', 100, 'USD', 'manual', 'other', 'merchant', 'ref-idem-1104')$q$, 'CD102');
select pg_temp.expect_error($q$insert into public.refunds (shop_id, payment_id, order_id, amount_minor, currency, mode, reason_code, requested_by_type, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111f1', 'a0000000-0000-4000-8000-0000000111a2', 100, 'PKR', 'manual', 'other', 'merchant', 'ref-idem-1105')$q$, 'CD102');
select pg_temp.expect_error($q$insert into public.refunds (shop_id, payment_id, order_id, amount_minor, currency, mode, reason_code, requested_by_type, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111f1', 'a0000000-0000-4000-8000-0000000111a1', 100, 'PKR', 'gateway', 'other', 'merchant', 'ref-idem-1106')$q$, 'CD102');
select pg_temp.expect_error($q$insert into public.refunds (shop_id, payment_id, order_id, amount_minor, currency, mode, reason_code, requested_by_type, status, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111f1', 'a0000000-0000-4000-8000-0000000111a1', 100, 'PKR', 'manual', 'other', 'merchant', 'approved', 'ref-idem-1107')$q$, 'CD102');
select pg_temp.expect_error($q$insert into public.refunds (shop_id, payment_id, order_id, amount_minor, currency, mode, reason_code, requested_by_type, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111f1', 'a0000000-0000-4000-8000-0000000111a1', 0, 'PKR', 'manual', 'other', 'merchant', 'ref-idem-1108')$q$, '23514');
select pg_temp.expect_error($q$insert into public.refunds (shop_id, payment_id, order_id, amount_minor, currency, mode, reason_code, requested_by_type, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111f1', 'a0000000-0000-4000-8000-0000000111a1', 100, 'PKR', 'manual', 'because I say so', 'merchant', 'ref-idem-1109')$q$, '23514');
select pg_temp.expect_error($q$insert into public.refunds (shop_id, payment_id, order_id, amount_minor, currency, mode, reason_code, requested_by_type, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111f1', 'a0000000-0000-4000-8000-0000000111a1', 100, 'PKR', 'manual', 'other', 'merchant', 'ref-idem-1101')$q$, '23505');
-- a request in the name of someone else
select pg_temp.expect_error($q$insert into public.refunds (shop_id, payment_id, order_id, amount_minor, currency, mode, reason_code, requested_by_type, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111f1', 'a0000000-0000-4000-8000-0000000111a1', 100, 'PKR', 'manual', 'other', 'ai', 'ref-idem-1110')$q$, 'CD102');
reset role;

-- an unanswered request counts for nothing: a second request of 4500 is fine next to the 1000 that waits
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'ai', true);
insert into public.refunds (id, shop_id, payment_id, order_id, amount_minor, currency, mode, reason_code, requested_by_type, idempotency_key)
values ('a0000000-0000-4000-8000-0000000111e2', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111f1', 'a0000000-0000-4000-8000-0000000111a1', 4500, 'PKR', 'manual', 'wrong_item', 'ai', 'ref-idem-1111');
-- the AI opens in its own name only, and an actor that is not said opens nothing
select pg_temp.expect_error($q$insert into public.refunds (shop_id, payment_id, order_id, amount_minor, currency, mode, reason_code, requested_by_type, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111f1', 'a0000000-0000-4000-8000-0000000111a1', 100, 'PKR', 'manual', 'other', 'system', 'ref-idem-1112')$q$, 'CD102');
select set_config('app.actor_type', 'none', true);
select pg_temp.expect_error($q$insert into public.refunds (shop_id, payment_id, order_id, amount_minor, currency, mode, reason_code, requested_by_type, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111f1', 'a0000000-0000-4000-8000-0000000111a1', 100, 'PKR', 'manual', 'other', 'system', 'ref-idem-1113')$q$, 'CD102');
-- the AI never changes a refund: not to approve, not to anything
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$update public.refunds set status = 'approved', version = 2 where id = 'a0000000-0000-4000-8000-0000000111e2'$q$, 'CD107');
select pg_temp.expect_error($q$update public.refunds set status = 'rejected', status_reason = 'x', version = 2 where id = 'a0000000-0000-4000-8000-0000000111e1'$q$, 'CD107');
-- the system does not approve either: the move belongs to the merchant
select set_config('app.actor_type', 'system', true);
select pg_temp.expect_error($q$update public.refunds set status = 'approved', version = 2 where id = 'a0000000-0000-4000-8000-0000000111e1'$q$, 'CD108');
reset role;

-- 2. Approval: a person, with the sum as it is now --------------------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0111', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
-- invalid moves, a missing version step, a reason set by hand, a decision set by hand
select pg_temp.expect_error($q$update public.refunds set status = 'completed', version = 2 where id = 'a0000000-0000-4000-8000-0000000111e1'$q$, 'CD108');
select pg_temp.expect_error($q$update public.refunds set status = 'approved' where id = 'a0000000-0000-4000-8000-0000000111e1'$q$, 'CD106');
select pg_temp.expect_error($q$update public.refunds set status = 'approved', status_reason = 'x', version = 2 where id = 'a0000000-0000-4000-8000-0000000111e1'$q$, 'CD111');
select pg_temp.expect_error($q$update public.refunds set decided_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0111', version = 2 where id = 'a0000000-0000-4000-8000-0000000111e1'$q$, '42501');
select pg_temp.expect_error($q$update public.refunds set amount_minor = 1, version = 2 where id = 'a0000000-0000-4000-8000-0000000111e1'$q$, '42501');
select pg_temp.expect_error($q$update public.refunds set status_reason = 'x', version = 2 where id = 'a0000000-0000-4000-8000-0000000111e1'$q$, 'CD108');
update public.refunds set status = 'approved', version = 2 where id = 'a0000000-0000-4000-8000-0000000111e1';
do $$
declare r public.refunds;
begin
  select * into r from public.refunds where id = 'a0000000-0000-4000-8000-0000000111e1';
  if r.decided_by is distinct from 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0111'::uuid or r.decided_at is null then raise exception 'the trigger must record who decided and when'; end if;
end $$;
-- 1000 is promised; the second request of 4500 would make 5500: refused. It is rejected instead, and a rejection needs a reason.
select pg_temp.expect_error($q$update public.refunds set status = 'approved', version = 2 where id = 'a0000000-0000-4000-8000-0000000111e2'$q$, 'CD110');
select pg_temp.expect_error($q$update public.refunds set status = 'rejected', version = 2 where id = 'a0000000-0000-4000-8000-0000000111e2'$q$, 'CD111');
update public.refunds set status = 'rejected', status_reason = 'more than we can refund', version = 2 where id = 'a0000000-0000-4000-8000-0000000111e2';
select pg_temp.expect_error($q$update public.refunds set status = 'approved', version = 3 where id = 'a0000000-0000-4000-8000-0000000111e2'$q$, 'CD105');
reset role;
-- a person who is not a member of the shop is refused by the trigger even when the row policy of the worker lets the statement through
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0111', true);
select pg_temp.expect_error($q$update public.refunds set status = 'failed', status_reason = 'x', version = 3 where id = 'a0000000-0000-4000-8000-0000000111e1'$q$, 'CD109');
reset role;

-- 3. Completion by the merchant adds the refund to the payment --------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0111', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
-- a provider id and a provider move do not belong to a manual refund; the system could not complete a manual refund
select pg_temp.expect_error($q$update public.refunds set status = 'completed', external_refund_id = 'prov-1', version = 3 where id = 'a0000000-0000-4000-8000-0000000111e1'$q$, 'CD111');
select pg_temp.expect_error($q$update public.refunds set status = 'processing', version = 3 where id = 'a0000000-0000-4000-8000-0000000111e1'$q$, 'CD108');
-- by hand the payment cannot be touched: no right on the sum, and a refund move without the refund trigger is refused even with the flag said by hand
select pg_temp.expect_error($q$update public.payments set refunded_minor = 1000, version = 3 where id = 'a0000000-0000-4000-8000-0000000111f1'$q$, '42501');
select set_config('app.refund_apply', 'on', true);
-- (the move table refuses it first, because a merchant does not make refund moves; the CD100 rule is the second line of defence)
select pg_temp.expect_error($q$update public.payments set status = 'partially_refunded', version = 3 where id = 'a0000000-0000-4000-8000-0000000111f1'$q$, 'CD097');
select set_config('app.refund_apply', 'off', true);
update public.refunds set status = 'completed', version = 3 where id = 'a0000000-0000-4000-8000-0000000111e1';
do $$
declare p public.payments; r public.refunds;
begin
  select * into p from public.payments where id = 'a0000000-0000-4000-8000-0000000111f1';
  select * into r from public.refunds where id = 'a0000000-0000-4000-8000-0000000111e1';
  if p.status <> 'partially_refunded' or p.refunded_minor <> 1000 or p.version <> 3 then raise exception 'the payment must be partially refunded by 1000, got % % v%', p.status, p.refunded_minor, p.version; end if;
  if r.completed_at is null then raise exception 'the completion time is written by the trigger'; end if;
  if (select count(*) from public.payment_events where payment_id = p.id and to_status = 'partially_refunded') <> 1 then raise exception 'the payment history must show the refund move'; end if;
end $$;
-- a finished refund never changes
select pg_temp.expect_error($q$update public.refunds set status = 'failed', status_reason = 'x', version = 4 where id = 'a0000000-0000-4000-8000-0000000111e1'$q$, 'CD105');
-- the second refund takes the rest: 4000. 4001 is more than is left.
select pg_temp.expect_error($q$insert into public.refunds (shop_id, payment_id, order_id, amount_minor, currency, mode, reason_code, requested_by_type, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111f1', 'a0000000-0000-4000-8000-0000000111a1', 4001, 'PKR', 'manual', 'other', 'merchant', 'ref-idem-1114')$q$, 'CD110');
insert into public.refunds (id, shop_id, payment_id, order_id, amount_minor, currency, mode, reason_code, requested_by_type, idempotency_key)
values ('a0000000-0000-4000-8000-0000000111e3', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111f1', 'a0000000-0000-4000-8000-0000000111a1', 4000, 'PKR', 'manual', 'customer_returned_item', 'merchant', 'ref-idem-1115');
update public.refunds set status = 'approved', version = 2 where id = 'a0000000-0000-4000-8000-0000000111e3';
update public.refunds set status = 'completed', version = 3 where id = 'a0000000-0000-4000-8000-0000000111e3';
do $$
declare p public.payments;
begin
  select * into p from public.payments where id = 'a0000000-0000-4000-8000-0000000111f1';
  if p.status <> 'refunded' or p.refunded_minor <> 5000 then raise exception 'the payment must be refunded in full, got % %', p.status, p.refunded_minor; end if;
end $$;
-- a refunded payment cannot be refunded again
select pg_temp.expect_error($q$insert into public.refunds (shop_id, payment_id, order_id, amount_minor, currency, mode, reason_code, requested_by_type, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111f1', 'a0000000-0000-4000-8000-0000000111a1', 1, 'PKR', 'manual', 'other', 'merchant', 'ref-idem-1116')$q$, 'CD110');
-- the histories cannot be written or changed by anyone
select pg_temp.expect_error($q$update public.refund_events set reason = 'x'$q$, '42501');
select pg_temp.expect_error($q$delete from public.refund_events$q$, '42501');
select pg_temp.expect_error($q$insert into public.refund_events (shop_id, refund_id, to_status, actor_type) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111e1', 'requested', 'user')$q$, '42501');
select pg_temp.expect_error($q$delete from public.refunds$q$, '42501');
reset role;

-- 4. Returns ----------------------------------------------------------------------------------------------------------------------------------------
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'ai', true);
-- an order that is not completed, a person named by the AI
select pg_temp.expect_error($q$insert into public.returns (shop_id, order_id, requested_by_type, reason_code, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111a3', 'ai', 'item_damaged', 'ret-idem-1101')$q$, 'CD113');
select pg_temp.expect_error($q$insert into public.returns (shop_id, order_id, requested_by_type, requested_by, reason_code, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111a2', 'ai', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0111', 'item_damaged', 'ret-idem-1102')$q$, 'CD113');
insert into public.returns (id, shop_id, order_id, requested_by_type, reason_code, idempotency_key)
values ('a0000000-0000-4000-8000-0000000111d1', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111a1', 'ai', 'item_damaged', 'ret-idem-1103');
-- one open return per order
select pg_temp.expect_error($q$insert into public.returns (shop_id, order_id, requested_by_type, reason_code, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111a1', 'ai', 'wrong_item', 'ret-idem-1104')$q$, '23505');
-- items: the right order, not more than ordered, only while requested
insert into public.return_items (shop_id, return_id, order_item_id, quantity) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111d1', 'a0000000-0000-4000-8000-0000000111b1', 1);
select pg_temp.expect_error($q$insert into public.return_items (shop_id, return_id, order_item_id, quantity) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111d1', 'a0000000-0000-4000-8000-0000000111b1', 1)$q$, '23505');
select pg_temp.expect_error($q$update public.return_items set quantity = 2$q$, '42501');
-- the AI never changes a return
select pg_temp.expect_error($q$update public.returns set status = 'approved', version = 2 where id = 'a0000000-0000-4000-8000-0000000111d1'$q$, 'CD118');
reset role;

set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0111', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error($q$update public.returns set status = 'received', version = 2 where id = 'a0000000-0000-4000-8000-0000000111d1'$q$, 'CD119');
select pg_temp.expect_error($q$update public.returns set status = 'rejected', version = 2 where id = 'a0000000-0000-4000-8000-0000000111d1'$q$, 'CD121');
update public.returns set status = 'approved', version = 2 where id = 'a0000000-0000-4000-8000-0000000111d1';
select pg_temp.expect_error($q$insert into public.return_items (shop_id, return_id, order_item_id, quantity) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000111d1', 'a0000000-0000-4000-8000-0000000111b1', 1)$q$, 'CD122');
update public.returns set status = 'received', version = 3 where id = 'a0000000-0000-4000-8000-0000000111d1';
-- a received return is closed with a real outcome only
select pg_temp.expect_error($q$update public.returns set status = 'closed', outcome = 'item_never_sent', version = 4 where id = 'a0000000-0000-4000-8000-0000000111d1'$q$, 'CD121');
select pg_temp.expect_error($q$update public.returns set status = 'closed', version = 4 where id = 'a0000000-0000-4000-8000-0000000111d1'$q$, '23514');
update public.returns set status = 'closed', outcome = 'refund_requested', version = 4 where id = 'a0000000-0000-4000-8000-0000000111d1';
select pg_temp.expect_error($q$update public.returns set status = 'closed', outcome = 'no_remedy', version = 5 where id = 'a0000000-0000-4000-8000-0000000111d1'$q$, 'CD116');
do $$
begin
  if (select count(*) from public.return_events where return_id = 'a0000000-0000-4000-8000-0000000111d1') <> 4 then raise exception 'opening + approval + receipt + closing = 4 events'; end if;
  if (select received_at is null or closed_at is null or decided_at is null from public.returns where id = 'a0000000-0000-4000-8000-0000000111d1') then raise exception 'the trigger writes the times'; end if;
end $$;
reset role;

-- 5. Another shop sees none of it -------------------------------------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0111', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
select set_config('app.actor_type', 'user', true);
do $$
begin
  if (select count(*) from public.refunds) <> 0 or (select count(*) from public.returns) <> 0 or (select count(*) from public.refund_events) <> 0 or (select count(*) from public.return_items) <> 0 then
    raise exception 'shop B must not see the refunds or returns of shop A';
  end if;
end $$;
select pg_temp.expect_error($q$insert into public.refunds (shop_id, payment_id, order_id, amount_minor, currency, mode, reason_code, requested_by_type, idempotency_key) values (current_setting('test.shop_b')::uuid, 'a0000000-0000-4000-8000-0000000111f1', 'a0000000-0000-4000-8000-0000000111a1', 100, 'PKR', 'manual', 'other', 'merchant', 'ref-idem-1117')$q$, 'CD102');
reset role;

rollback;
