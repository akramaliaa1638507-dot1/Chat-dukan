-- Phase 99 (old name 34 part 2): checks for migration 20261205160000_orders.sql (orders, order_items, order_events, the state machine trigger).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/orders.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run.
-- SQLSTATE: CD080 not a draft, CD081 events append only, CD082 erasure only blanks, CD083 identity, CD084 finished, CD085 version, CD086 frozen,
-- CD087 AI status change, CD088 invalid transition, CD089 cancel reason, CD090 approval; 23514 check, 23505 unique, 23503 foreign key, 42501 no right.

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
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa99', 'authenticated', 'authenticated', 'a99@example.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb99', 'authenticated', 'authenticated', 'b99@example.test');
insert into public.profiles (user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa99'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb99');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa99', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa99', 'Shop A', 'shop-a-test99', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb99', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb99', 'Shop B', 'shop-b-test99', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
select set_config('app.actor_type', 'user', true);
insert into public.customers (id, shop_id, display_name) values ('b0000000-0000-4000-8000-0000000000c9', current_setting('test.shop_b')::uuid, 'Bilal');
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa99', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
insert into public.customers (id, shop_id, display_name, phone_e164) values ('a0000000-0000-4000-8000-0000000000c9', current_setting('test.shop_a')::uuid, 'Ayesha', '+923001119999');
reset role;

-- 1. A new order is a draft, numbered per shop, with its first event ---------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa99', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
insert into public.orders (id, shop_id, customer_id, currency, subtotal_minor, delivery_fee_minor, total_minor, placed_by_type, idempotency_key, shipping_address, customer_snapshot)
values ('a0000000-0000-4000-8000-000000000011', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000c9', 'PKR', 5000, 0, 5000, 'merchant', 'idem-key-0001', '{"city":"Lahore"}', '{"name":"Ayesha"}'),
       ('a0000000-0000-4000-8000-000000000012', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000c9', 'PKR', 1000, 100, 1100, 'merchant', 'idem-key-0002', '{}', '{}');
do $$
begin
  if (select array_agg(order_number order by order_number) from public.orders) is distinct from array[1::bigint, 2] then raise exception 'order numbers must be 1 and 2'; end if;
  if (select count(*) from public.order_events where from_status is null and to_status = 'draft') <> 2 then raise exception 'two start events expected'; end if;
end $$;
-- a total that does not add up, a bad start status, a repeated key, another shop's customer
select pg_temp.expect_error($q$insert into public.orders (shop_id, customer_id, currency, subtotal_minor, total_minor, placed_by_type, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000c9', 'PKR', 100, 99, 'merchant', 'idem-key-0003')$q$, '23514');
select pg_temp.expect_error($q$insert into public.orders (shop_id, customer_id, currency, subtotal_minor, total_minor, placed_by_type, idempotency_key, status) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000c9', 'PKR', 100, 100, 'merchant', 'idem-key-0004', 'accepted')$q$, 'CD080');
select pg_temp.expect_error($q$insert into public.orders (shop_id, customer_id, currency, subtotal_minor, total_minor, placed_by_type, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000c9', 'PKR', 100, 100, 'merchant', 'idem-key-0001')$q$, '23505');
select pg_temp.expect_error($q$insert into public.orders (shop_id, customer_id, currency, subtotal_minor, total_minor, placed_by_type, idempotency_key) values (current_setting('test.shop_a')::uuid, 'b0000000-0000-4000-8000-0000000000c9', 'PKR', 100, 100, 'merchant', 'idem-key-0005')$q$, '23503');
select pg_temp.expect_error($q$insert into public.orders (shop_id, customer_id, currency, subtotal_minor, total_minor, placed_by_type, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000c9', 'PKR', 100, 100, 'robot', 'idem-key-0006')$q$, '23514');

-- 2. Items while the order is a draft ------------------------------------------------------------------------------------------------------------
insert into public.order_items (shop_id, order_id, product_name_snapshot, unit_price_minor, quantity, line_total_minor)
values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000011', 'Shirt', 2500, 2, 5000);
select pg_temp.expect_error($q$insert into public.order_items (shop_id, order_id, product_name_snapshot, unit_price_minor, quantity, line_total_minor) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000011', 'Shirt', 2500, 2, 4999)$q$, '23514');
select pg_temp.expect_error($q$insert into public.order_items (shop_id, order_id, product_name_snapshot, unit_price_minor, quantity, line_total_minor) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000011', 'Shirt', 2500, 0, 0)$q$, '23514');

-- 3. The state machine -----------------------------------------------------------------------------------------------------------------------------
-- a change must add 1 to the version; an unlisted move is refused; the draft may still change its figures
select pg_temp.expect_error($q$update public.orders set status = 'awaiting_confirmation' where id = 'a0000000-0000-4000-8000-000000000011'$q$, 'CD085');
select pg_temp.expect_error($q$update public.orders set status = 'accepted', version = 2 where id = 'a0000000-0000-4000-8000-000000000011'$q$, 'CD088');
select pg_temp.expect_error($q$update public.orders set status = 'completed', version = 2 where id = 'a0000000-0000-4000-8000-000000000011'$q$, 'CD088');
update public.orders set delivery_fee_minor = 200, total_minor = 5200, version = 2 where id = 'a0000000-0000-4000-8000-000000000011';
update public.orders set status = 'awaiting_confirmation', version = 3 where id = 'a0000000-0000-4000-8000-000000000011';
-- frozen after the draft; identity never changes; items are closed
select pg_temp.expect_error($q$update public.orders set total_minor = 1, subtotal_minor = 1, delivery_fee_minor = 0, version = 4 where id = 'a0000000-0000-4000-8000-000000000011'$q$, 'CD086');
select pg_temp.expect_error($q$update public.orders set customer_snapshot = '{"name":"Other"}', version = 4 where id = 'a0000000-0000-4000-8000-000000000011'$q$, 'CD086');
select pg_temp.expect_error($q$update public.orders set order_number = 9 where id = 'a0000000-0000-4000-8000-000000000011'$q$, '42501');
select pg_temp.expect_error($q$insert into public.order_items (shop_id, order_id, product_name_snapshot, unit_price_minor, quantity, line_total_minor) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000011', 'Late', 1, 1, 1)$q$, '42501');
-- a cancellation needs a reason; the reason cannot be set without the move
select pg_temp.expect_error($q$update public.orders set status = 'cancelled', version = 4 where id = 'a0000000-0000-4000-8000-000000000011'$q$, 'CD089');
select pg_temp.expect_error($q$update public.orders set cancel_reason = 'x', version = 4 where id = 'a0000000-0000-4000-8000-000000000011'$q$, 'CD089');
-- to the merchant (approval path)
update public.orders set status = 'awaiting_approval', version = 4 where id = 'a0000000-0000-4000-8000-000000000011';
-- the approval is not set by hand, and needs a person with orders.approve
select pg_temp.expect_error($q$update public.orders set approved_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa99' where id = 'a0000000-0000-4000-8000-000000000011'$q$, '42501');
reset role;
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'system', true);
select pg_temp.expect_error($q$update public.orders set status = 'accepted', version = 5 where id = 'a0000000-0000-4000-8000-000000000011'$q$, 'CD090');
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$update public.orders set status = 'cancelled', cancel_reason = 'ai says so', version = 5 where id = 'a0000000-0000-4000-8000-000000000011'$q$, 'CD087');
reset role;
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa99', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
update public.orders set status = 'accepted', version = 5 where id = 'a0000000-0000-4000-8000-000000000011';
do $$
declare o public.orders;
begin
  select * into o from public.orders where id = 'a0000000-0000-4000-8000-000000000011';
  if o.approved_by is distinct from 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa99'::uuid or o.approved_at is null then raise exception 'the trigger must record the approval'; end if;
  if (select count(*) from public.order_events where order_id = o.id) <> 4 then raise exception 'start + 3 moves = 4 events, got %', (select count(*) from public.order_events where order_id = o.id); end if;
end $$;
update public.orders set status = 'confirmed', version = 6 where id = 'a0000000-0000-4000-8000-000000000011';
update public.orders set status = 'cancelled', cancel_reason = 'customer asked', version = 7 where id = 'a0000000-0000-4000-8000-000000000011';
-- a finished order is closed
select pg_temp.expect_error($q$update public.orders set delivery_fee_mode = 'x', version = 8 where id = 'a0000000-0000-4000-8000-000000000011'$q$, 'CD084');
select pg_temp.expect_error($q$update public.orders set status = 'draft', version = 8 where id = 'a0000000-0000-4000-8000-000000000011'$q$, 'CD084');
-- a customer who declines while waiting is a move of the table
update public.orders set status = 'awaiting_confirmation', version = 2 where id = 'a0000000-0000-4000-8000-000000000012' and status = 'draft';
update public.orders set status = 'cancelled', cancel_reason = 'declined', version = 3 where id = 'a0000000-0000-4000-8000-000000000012';

-- 4. History is append only; no delete ------------------------------------------------------------------------------------------------------------
select pg_temp.expect_error($q$update public.order_events set reason = 'x'$q$, '42501');
select pg_temp.expect_error($q$delete from public.order_events$q$, '42501');
select pg_temp.expect_error($q$insert into public.order_events (shop_id, order_id, to_status, actor_type) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000011', 'draft', 'user')$q$, '42501');
select pg_temp.expect_error($q$delete from public.orders$q$, '42501');
reset role;
select pg_temp.expect_error($q$update public.order_events set reason = 'x'$q$, 'CD081');

-- 5. Erasure: only blanking, only with the privacy flag, even on a finished order ----------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa99', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error($q$update public.orders set customer_snapshot = '{}', shipping_address = '{}' where id = 'a0000000-0000-4000-8000-000000000011'$q$, 'CD084');
select set_config('app.privacy_request', 'on', true);
select pg_temp.expect_error($q$update public.orders set customer_snapshot = '{"name":"Z"}' where id = 'a0000000-0000-4000-8000-000000000011'$q$, 'CD082');
select pg_temp.expect_error($q$update public.orders set customer_snapshot = '{}', delivery_fee_mode = 'x' where id = 'a0000000-0000-4000-8000-000000000011'$q$, 'CD082');
update public.orders set customer_snapshot = '{}'::jsonb, shipping_address = '{}'::jsonb where shop_id = current_setting('test.shop_a')::uuid and customer_id = 'a0000000-0000-4000-8000-0000000000c9';
do $$
begin
  if exists (select 1 from public.orders where customer_snapshot <> '{}'::jsonb or shipping_address <> '{}'::jsonb) then raise exception 'snapshots must be blank'; end if;
  if (select total_minor from public.orders where id = 'a0000000-0000-4000-8000-000000000011') <> 5200 then raise exception 'the amounts must stay'; end if;
end $$;
reset role;

-- 6. Shop isolation and the list of the state machine ----------------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb99', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
select set_config('app.actor_type', 'user', true);
do $$
begin
  if (select count(*) from public.orders) <> 0 or (select count(*) from public.order_items) <> 0 or (select count(*) from public.order_events) <> 0 then
    raise exception 'shop B must see nothing of shop A';
  end if;
end $$;
reset role;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated', 'app_platform_ai'] loop
    if has_table_privilege(r, 'public.orders', 'SELECT') or has_table_privilege(r, 'public.order_items', 'SELECT') or has_table_privilege(r, 'public.order_events', 'SELECT') then
      raise exception '% must have no right on the order tables', r;
    end if;
  end loop;
  if has_table_privilege('app_api', 'public.orders', 'DELETE') or has_table_privilege('app_worker', 'public.orders', 'DELETE') then raise exception 'no backend role may delete orders'; end if;
  if has_table_privilege('app_api', 'public.order_events', 'INSERT') or has_table_privilege('app_api', 'public.order_events', 'UPDATE') then raise exception 'order events are written by the trigger only'; end if;
end $$;

rollback;
