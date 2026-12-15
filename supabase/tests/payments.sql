-- Phase 104 (old name 36 part 2): checks for migration 20261206120000_payments.sql (payments, payment_events, the payment state machine trigger).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/payments.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run.
-- SQLSTATE: CD091 opening, CD092 events append only, CD093 identity or frozen evidence, CD094 finished, CD095 version, CD096 AI or unknown actor,
-- CD097 invalid move, CD098 permission, CD099 verification level, CD100 refund moves, CD101 reason or confirmation by hand;
-- 23514 check, 23505 unique, 23503 foreign key, 42501 no right.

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
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0104', 'authenticated', 'authenticated', 'a104@example.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0104', 'authenticated', 'authenticated', 'b104@example.test');
insert into public.profiles (user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0104'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0104');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0104', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0104', 'Shop A', 'shop-a-test104', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0104', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0104', 'Shop B', 'shop-b-test104', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
select set_config('app.actor_type', 'user', true);
insert into public.customers (id, shop_id, display_name) values ('b0000000-0000-4000-8000-0000000001c4', current_setting('test.shop_b')::uuid, 'Bilal');
insert into public.orders (id, shop_id, customer_id, currency, subtotal_minor, total_minor, placed_by_type, idempotency_key)
values ('b0000000-0000-4000-8000-0000000001b1', current_setting('test.shop_b')::uuid, 'b0000000-0000-4000-8000-0000000001c4', 'PKR', 700, 700, 'merchant', 'idem-b-104-01');
update public.orders set status = 'awaiting_confirmation', version = 2 where id = 'b0000000-0000-4000-8000-0000000001b1';
update public.orders set status = 'accepted', version = 3 where id = 'b0000000-0000-4000-8000-0000000001b1';

select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0104', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
insert into public.customers (id, shop_id, display_name) values ('a0000000-0000-4000-8000-0000000001c4', current_setting('test.shop_a')::uuid, 'Ayesha');
-- four orders in shop A: three accepted (5000, 3000, 2000), one still a draft (1000)
insert into public.orders (id, shop_id, customer_id, currency, subtotal_minor, total_minor, placed_by_type, idempotency_key) values
  ('a0000000-0000-4000-8000-0000000001a1', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000001c4', 'PKR', 5000, 5000, 'merchant', 'idem-a-104-01'),
  ('a0000000-0000-4000-8000-0000000001a2', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000001c4', 'PKR', 3000, 3000, 'merchant', 'idem-a-104-02'),
  ('a0000000-0000-4000-8000-0000000001a3', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000001c4', 'PKR', 2000, 2000, 'merchant', 'idem-a-104-03'),
  ('a0000000-0000-4000-8000-0000000001a4', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000001c4', 'PKR', 1000, 1000, 'merchant', 'idem-a-104-04');
update public.orders set status = 'awaiting_confirmation', version = 2 where id in ('a0000000-0000-4000-8000-0000000001a1', 'a0000000-0000-4000-8000-0000000001a2', 'a0000000-0000-4000-8000-0000000001a3');
update public.orders set status = 'accepted', version = 3 where id in ('a0000000-0000-4000-8000-0000000001a1', 'a0000000-0000-4000-8000-0000000001a2', 'a0000000-0000-4000-8000-0000000001a3');
insert into public.integration_accounts (id, shop_id, provider_type, provider_key, status, external_account_id)
values ('a0000000-0000-4000-8000-0000000001d1', current_setting('test.shop_a')::uuid, 'gateway', 'safepay', 'connected', 'acct-104');
insert into public.message_media (id, shop_id, kind, mime, size_bytes, storage_path)
values ('a0000000-0000-4000-8000-0000000001e1', current_setting('test.shop_a')::uuid, 'image', 'image/jpeg', 1000, current_setting('test.shop_a') || '/proof-104.jpg');
reset role;

-- 1. Opening a payment ------------------------------------------------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0104', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
insert into public.payments (id, shop_id, order_id, method_key, provider_key, amount_minor, currency, idempotency_key)
values ('a0000000-0000-4000-8000-0000000001f1', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000001a1', 'manual_wallet', 'easypaisa', 5000, 'PKR', 'pay-idem-0001');
do $$
begin
  if (select count(*) from public.payment_events where payment_id = 'a0000000-0000-4000-8000-0000000001f1' and from_status is null and to_status = 'pending') <> 1 then raise exception 'one opening event expected'; end if;
end $$;
-- a draft order, a wrong amount, a wrong currency, another shop's order, a second live payment, a payment that starts confirmed, a repeated key
select pg_temp.expect_error($q$insert into public.payments (shop_id, order_id, method_key, amount_minor, currency, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000001a4', 'cod', 1000, 'PKR', 'pay-idem-0002')$q$, 'CD091');
select pg_temp.expect_error($q$insert into public.payments (shop_id, order_id, method_key, amount_minor, currency, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000001a2', 'cod', 2999, 'PKR', 'pay-idem-0003')$q$, 'CD091');
select pg_temp.expect_error($q$insert into public.payments (shop_id, order_id, method_key, amount_minor, currency, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000001a2', 'cod', 3000, 'USD', 'pay-idem-0004')$q$, 'CD091');
select pg_temp.expect_error($q$insert into public.payments (shop_id, order_id, method_key, amount_minor, currency, idempotency_key) values (current_setting('test.shop_a')::uuid, 'b0000000-0000-4000-8000-0000000001b1', 'cod', 700, 'PKR', 'pay-idem-0005')$q$, 'CD091');
select pg_temp.expect_error($q$insert into public.payments (shop_id, order_id, method_key, amount_minor, currency, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000001a1', 'cod', 5000, 'PKR', 'pay-idem-0006')$q$, '23505');
select pg_temp.expect_error($q$insert into public.payments (shop_id, order_id, method_key, amount_minor, currency, idempotency_key, status, verification_level) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000001a2', 'cod', 3000, 'PKR', 'pay-idem-0007', 'confirmed', 'merchant_confirmed')$q$, 'CD091');
select pg_temp.expect_error($q$insert into public.payments (shop_id, order_id, method_key, amount_minor, currency, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000001a2', 'cod', 0, 'PKR', 'pay-idem-0008')$q$, 'CD091');
select pg_temp.expect_error($q$insert into public.payments (shop_id, order_id, method_key, amount_minor, currency, idempotency_key, reference_claimed) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000001a2', 'cod', 3000, 'PKR', 'pay-idem-0009', 'TXN123456')$q$, 'CD091');
select pg_temp.expect_error($q$insert into public.payments (shop_id, order_id, method_key, amount_minor, currency, idempotency_key, payment_link_url) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000001a2', 'cod', 3000, 'PKR', 'pay-idem-0010', 'https://pay.example.test/x')$q$, '23514');
reset role;
-- the AI and an unknown actor never open a payment
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$insert into public.payments (shop_id, order_id, method_key, amount_minor, currency, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000001a2', 'cod', 3000, 'PKR', 'pay-idem-0011')$q$, 'CD091');
select set_config('app.actor_type', 'none', true);
select pg_temp.expect_error($q$insert into public.payments (shop_id, order_id, method_key, amount_minor, currency, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000001a2', 'cod', 3000, 'PKR', 'pay-idem-0012')$q$, 'CD091');
reset role;

-- 2. A manual wallet proof: recorded, checked, never a confirmation ---------------------------------------------------------------------------------
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'system', true);
-- no proof time: the table says an awaiting payment has a proof; a proof level for a proof under review is refused; an unknown flag is refused
select pg_temp.expect_error($q$update public.payments set status = 'awaiting_review', version = 2 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, '23514');
select pg_temp.expect_error($q$update public.payments set status = 'awaiting_review', verification_level = 'provider_confirmed', reference_claimed = 'TXN123456', proof_received_at = now(), version = 2 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, 'CD099');
select pg_temp.expect_error($q$update public.payments set status = 'awaiting_review', verification_level = 'screenshot_checked', reference_claimed = 'TXN123456', proof_received_at = now(), proof_flags = '["made_up"]', version = 2 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, '23514');
select pg_temp.expect_error($q$update public.payments set status = 'awaiting_review', verification_level = 'screenshot_checked', reference_claimed = 'has space', proof_received_at = now(), version = 2 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, '23514');
-- skipping a step is not a move
select pg_temp.expect_error($q$update public.payments set status = 'refunded', version = 2 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, 'CD097');
select pg_temp.expect_error($q$update public.payments set status = 'authorized', verification_level = 'provider_confirmed', version = 2 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, 'CD097');
-- the valid move: proof received, the layered checks passed
update public.payments set status = 'awaiting_review', verification_level = 'screenshot_checked', reference_claimed = 'TXN123456', claimed_amount_minor = 5000, claimed_paid_at = now(), proof_media_id = 'a0000000-0000-4000-8000-0000000001e1', proof_received_at = now(), version = 2
 where id = 'a0000000-0000-4000-8000-0000000001f1';
-- a proof never confirms: not with its own level, not with the merchant's level said by the system
select pg_temp.expect_error($q$update public.payments set status = 'confirmed', verification_level = 'screenshot_checked', version = 3 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, 'CD099');
select pg_temp.expect_error($q$update public.payments set status = 'confirmed', verification_level = 'none', version = 3 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, 'CD099');
select pg_temp.expect_error($q$update public.payments set status = 'confirmed', verification_level = 'merchant_confirmed', version = 3 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, 'CD099');
-- the level does not change by itself; the reason and the confirmation are set with the move
select pg_temp.expect_error($q$update public.payments set verification_level = 'provider_confirmed', version = 3 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, 'CD099');
select pg_temp.expect_error($q$update public.payments set status_reason = 'x', version = 3 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, 'CD101');
select pg_temp.expect_error($q$update public.payments set confirmed_at = now(), version = 3 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, '42501');
-- the version, the identity, the refunds
select pg_temp.expect_error($q$update public.payments set reference_claimed = 'TXN999999' where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, 'CD095');
select pg_temp.expect_error($q$update public.payments set amount_minor = 1, version = 3 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, '42501');
select pg_temp.expect_error($q$update public.payments set refunded_minor = 100, version = 3 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, '42501');
-- a second picture while under review may change the proof and the level between the two proof-free levels
update public.payments set reference_claimed = 'TXN654321', verification_level = 'none', proof_flags = '["amount_mismatch"]', version = 3 where id = 'a0000000-0000-4000-8000-0000000001f1';
-- the AI never changes a payment
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$update public.payments set status = 'cancelled', status_reason = 'ai', version = 4 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, 'CD096');
select pg_temp.expect_error($q$update public.payments set reference_claimed = 'TXN111111', version = 4 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, 'CD096');
-- a person who is not a member (or has no permission) is refused by the trigger even when the row policy of the worker lets the statement through
select set_config('app.actor_type', 'user', true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0104', true);
select pg_temp.expect_error($q$update public.payments set status = 'confirmed', verification_level = 'merchant_confirmed', version = 4 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, 'CD098');
reset role;

-- the merchant (the owner holds payments.review) confirms after looking: merchant_confirmed, recorded by the trigger
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0104', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error($q$update public.payments set status = 'confirmed', verification_level = 'provider_confirmed', version = 4 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, 'CD099');
update public.payments set status = 'confirmed', verification_level = 'merchant_confirmed', version = 4 where id = 'a0000000-0000-4000-8000-0000000001f1';
do $$
declare p public.payments;
begin
  select * into p from public.payments where id = 'a0000000-0000-4000-8000-0000000001f1';
  if p.confirmed_by is distinct from 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0104'::uuid or p.confirmed_at is null then raise exception 'the trigger must record who confirmed and when'; end if;
  if (select count(*) from public.payment_events where payment_id = p.id) <> 3 then raise exception 'opening + review + confirmation = 3 events, got %', (select count(*) from public.payment_events where payment_id = p.id); end if;
end $$;
-- a confirmed payment keeps its proof (frozen), is not finished, and its refund moves are refused until phase 110
select pg_temp.expect_error($q$update public.payments set reference_claimed = 'TXN222222', version = 5 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, 'CD093');
select pg_temp.expect_error($q$update public.payments set status = 'cancelled', status_reason = 'late', version = 5 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, 'CD097');
reset role;
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'system', true);
select set_config('app.user_id', '', true);
select pg_temp.expect_error($q$update public.payments set status = 'refunded', version = 5 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, 'CD100');
select pg_temp.expect_error($q$update public.payments set status = 'partially_refunded', version = 5 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, 'CD100');
reset role;

-- 3. COD, cancellation, a finished payment, a new payment after it ----------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0104', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
insert into public.payments (id, shop_id, order_id, method_key, amount_minor, currency, idempotency_key)
values ('a0000000-0000-4000-8000-0000000001f2', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000001a2', 'cod', 3000, 'PKR', 'pay-idem-0101');
-- cash on delivery is never failed and never in review; a cancellation needs a reason
select pg_temp.expect_error($q$update public.payments set status = 'failed', status_reason = 'x', version = 2 where id = 'a0000000-0000-4000-8000-0000000001f2'$q$, 'CD097');
select pg_temp.expect_error($q$update public.payments set status = 'awaiting_review', verification_level = 'none', proof_received_at = now(), version = 2 where id = 'a0000000-0000-4000-8000-0000000001f2'$q$, 'CD097');
select pg_temp.expect_error($q$update public.payments set status = 'cancelled', version = 2 where id = 'a0000000-0000-4000-8000-0000000001f2'$q$, 'CD101');
update public.payments set status = 'cancelled', status_reason = 'order cancelled', version = 2 where id = 'a0000000-0000-4000-8000-0000000001f2';
-- finished: closed
select pg_temp.expect_error($q$update public.payments set status_reason = 'other', version = 3 where id = 'a0000000-0000-4000-8000-0000000001f2'$q$, 'CD094');
select pg_temp.expect_error($q$update public.payments set status = 'pending', version = 3 where id = 'a0000000-0000-4000-8000-0000000001f2'$q$, 'CD094');
-- the order may now get a new payment (the live key is free)
insert into public.payments (id, shop_id, order_id, method_key, amount_minor, currency, idempotency_key)
values ('a0000000-0000-4000-8000-0000000001f3', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000001a2', 'cod', 3000, 'PKR', 'pay-idem-0102');
-- COD is confirmed with the merchant's level only (the service checks delivery and cash first)
select pg_temp.expect_error($q$update public.payments set status = 'confirmed', verification_level = 'provider_confirmed', version = 2 where id = 'a0000000-0000-4000-8000-0000000001f3'$q$, 'CD099');
update public.payments set status = 'confirmed', verification_level = 'merchant_confirmed', version = 2 where id = 'a0000000-0000-4000-8000-0000000001f3';
reset role;

-- 4. A payment link: the provider confirms, the merchant does not ---------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0104', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
insert into public.payments (id, shop_id, order_id, method_key, provider_key, integration_account_id, amount_minor, currency, idempotency_key, expires_at)
values ('a0000000-0000-4000-8000-0000000001f4', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000001a3', 'gateway_link', 'safepay', 'a0000000-0000-4000-8000-0000000001d1', 2000, 'PKR', 'pay-idem-0201', now() + interval '30 minutes');
update public.payments set payment_link_url = 'https://pay.example.test/l/abc', external_payment_id = 'sp_123', version = 2 where id = 'a0000000-0000-4000-8000-0000000001f4';
-- the merchant cannot confirm a link payment; a reference cannot be stored on it
select pg_temp.expect_error($q$update public.payments set status = 'confirmed', verification_level = 'merchant_confirmed', version = 3 where id = 'a0000000-0000-4000-8000-0000000001f4'$q$, 'CD097');
select pg_temp.expect_error($q$update public.payments set reference_claimed = 'TXN123456', version = 3 where id = 'a0000000-0000-4000-8000-0000000001f4'$q$, '23514');
reset role;
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'system', true);
select pg_temp.expect_error($q$update public.payments set status = 'authorized', verification_level = 'none', version = 3 where id = 'a0000000-0000-4000-8000-0000000001f4'$q$, 'CD099');
update public.payments set status = 'authorized', verification_level = 'provider_confirmed', version = 3 where id = 'a0000000-0000-4000-8000-0000000001f4';
-- after the move the link and the expiry are frozen
select pg_temp.expect_error($q$update public.payments set payment_link_url = 'https://pay.example.test/l/other', version = 4 where id = 'a0000000-0000-4000-8000-0000000001f4'$q$, 'CD093');
update public.payments set status = 'confirmed', verification_level = 'provider_confirmed', version = 4 where id = 'a0000000-0000-4000-8000-0000000001f4';
do $$
begin
  if (select confirmed_by from public.payments where id = 'a0000000-0000-4000-8000-0000000001f4') is not null then raise exception 'a provider confirmation has no person'; end if;
end $$;
reset role;

-- 5. History is append only; no delete; the proof link is cut when the media is deleted ---------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0104', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error($q$update public.payment_events set reason = 'x'$q$, '42501');
select pg_temp.expect_error($q$delete from public.payment_events$q$, '42501');
select pg_temp.expect_error($q$insert into public.payment_events (shop_id, payment_id, to_status, verification_level, actor_type) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000001f1', 'pending', 'none', 'user')$q$, '42501');
select pg_temp.expect_error($q$delete from public.payments$q$, '42501');
reset role;
select pg_temp.expect_error($q$update public.payment_events set reason = 'x'$q$, 'CD092');
-- the file of the customer's picture goes away: the payment keeps everything else and only loses the link
select set_config('app.actor_type', 'system', true);
update public.message_media set file_state = 'pending_delete', delete_requested_at = now() where id = 'a0000000-0000-4000-8000-0000000001e1';
update public.message_media set file_state = 'deleted' where id = 'a0000000-0000-4000-8000-0000000001e1';
delete from public.message_media where id = 'a0000000-0000-4000-8000-0000000001e1';
select set_config('app.actor_type', 'user', true);
do $$
declare p public.payments;
begin
  select * into p from public.payments where id = 'a0000000-0000-4000-8000-0000000001f1';
  if p.proof_media_id is not null then raise exception 'the proof link must be cut'; end if;
  if p.status <> 'confirmed' or p.amount_minor <> 5000 or p.reference_claimed is null then raise exception 'the payment must keep its facts'; end if;
end $$;
-- identity never changes, even for a role with no column limit
select pg_temp.expect_error($q$update public.payments set amount_minor = 1, version = 6 where id = 'a0000000-0000-4000-8000-0000000001f1'$q$, 'CD093');

-- 6. Shop isolation and the rights ----------------------------------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0104', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
select set_config('app.actor_type', 'user', true);
do $$
begin
  if (select count(*) from public.payments) <> 0 or (select count(*) from public.payment_events) <> 0 then raise exception 'shop B must see nothing of shop A'; end if;
end $$;
-- and cannot open a payment for a shop A order, even naming shop A (the trigger runs before the row policy and refuses the other shop)
select pg_temp.expect_error($q$insert into public.payments (shop_id, order_id, method_key, amount_minor, currency, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000001a3', 'cod', 2000, 'PKR', 'pay-idem-0301')$q$, 'CD091');
reset role;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated', 'app_platform_ai'] loop
    if has_table_privilege(r, 'public.payments', 'SELECT') or has_table_privilege(r, 'public.payment_events', 'SELECT') then
      raise exception '% must have no right on the payment tables', r;
    end if;
  end loop;
  if has_table_privilege('app_api', 'public.payments', 'DELETE') or has_table_privilege('app_worker', 'public.payments', 'DELETE') then raise exception 'no backend role may delete payments'; end if;
  if has_table_privilege('app_api', 'public.payment_events', 'INSERT') or has_table_privilege('app_api', 'public.payment_events', 'UPDATE') then raise exception 'payment events are written by the trigger only'; end if;
  if has_column_privilege('app_api', 'public.payments', 'confirmed_by', 'UPDATE') or has_column_privilege('app_api', 'public.payments', 'refunded_minor', 'UPDATE') or has_column_privilege('app_worker', 'public.payments', 'amount_minor', 'UPDATE') then
    raise exception 'confirmation, refunded sum and amount have no update right';
  end if;
end $$;

rollback;
