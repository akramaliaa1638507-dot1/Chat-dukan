-- Phase 116 (old name 39 part 2): checks for migration 20261212120000_deliveries.sql (deliveries, their state machine trigger, cash on delivery rules).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/deliveries.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run.
-- SQLSTATE: CD123 opening, CD125 AI or unknown actor, CD126 identity, CD127 finished, CD128 version, CD129 invalid move or method or actor, CD130 permission or not
-- the assigned rider, CD131 assignee is not a rider, CD132 cash, CD133 reason, CD134 not a move and not a record. 23514 check, 23505 unique, 42501 no right.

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
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0116', 'authenticated', 'authenticated', 'a116@example.test'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccc0116', 'authenticated', 'authenticated', 'r1116@example.test'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddd0116', 'authenticated', 'authenticated', 'r2116@example.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0116', 'authenticated', 'authenticated', 'b116@example.test');
insert into public.profiles (user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0116'), ('cccccccc-cccc-4ccc-8ccc-cccccccc0116'), ('dddddddd-dddd-4ddd-8ddd-dddddddd0116'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0116');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0116', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0116', 'Shop A', 'shop-a-test116', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0116', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0116', 'Shop B', 'shop-b-test116', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;
-- two riders in shop A (the system role `rider`)
insert into public.memberships (shop_id, user_id, role_id)
select current_setting('test.shop_a')::uuid, v.u, r.id from (values ('cccccccc-cccc-4ccc-8ccc-cccccccc0116'::uuid), ('dddddddd-dddd-4ddd-8ddd-dddddddd0116'::uuid)) v(u) cross join public.roles r where r.key = 'rider' and r.shop_id is null;

-- Shop A: order 1 (5000, cash on delivery, confirmed), order 2 (3000, no payment, confirmed), order 3 (2000, only accepted)
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0116', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
insert into public.customers (id, shop_id, display_name) values ('a0000000-0000-4000-8000-0000000116c4', current_setting('test.shop_a')::uuid, 'Ayesha');
insert into public.orders (id, shop_id, customer_id, currency, subtotal_minor, total_minor, placed_by_type, idempotency_key) values
  ('a0000000-0000-4000-8000-0000000116a1', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000116c4', 'PKR', 5000, 5000, 'merchant', 'idem-a-116-01'),
  ('a0000000-0000-4000-8000-0000000116a2', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000116c4', 'PKR', 3000, 3000, 'merchant', 'idem-a-116-02'),
  ('a0000000-0000-4000-8000-0000000116a3', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000116c4', 'PKR', 2000, 2000, 'merchant', 'idem-a-116-03');
update public.orders set status = 'awaiting_confirmation', version = 2;
update public.orders set status = 'accepted', version = 3;
insert into public.payments (id, shop_id, order_id, method_key, amount_minor, currency, idempotency_key)
values ('a0000000-0000-4000-8000-0000000116f1', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000116a1', 'cod', 5000, 'PKR', 'pay-idem-1161');
update public.payments set status = 'confirmed', verification_level = 'merchant_confirmed', version = 2 where id = 'a0000000-0000-4000-8000-0000000116f1';
update public.orders set status = 'confirmed', version = 4 where id in ('a0000000-0000-4000-8000-0000000116a1', 'a0000000-0000-4000-8000-0000000116a2');
reset role;

-- 1. Opening ----------------------------------------------------------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0116', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
-- the cash due is the order's cash on delivery payment, nothing else
select pg_temp.expect_error($q$insert into public.deliveries (shop_id, order_id, method, requested_by_type, currency, cod_amount_minor, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000116a1', 'own_rider', 'merchant', 'PKR', 4000, 'del-idem-1160')$q$, 'CD132');
select pg_temp.expect_error($q$insert into public.deliveries (shop_id, order_id, method, requested_by_type, currency, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000116a1', 'own_rider', 'merchant', 'PKR', 'del-idem-1161')$q$, 'CD132');
-- an order that is not confirmed, a wrong currency, a courier without a courier key, a rider named too early, a started status
select pg_temp.expect_error($q$insert into public.deliveries (shop_id, order_id, method, requested_by_type, currency, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000116a3', 'own_rider', 'merchant', 'PKR', 'del-idem-1162')$q$, 'CD123');
select pg_temp.expect_error($q$insert into public.deliveries (shop_id, order_id, method, requested_by_type, currency, cod_amount_minor, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000116a1', 'own_rider', 'merchant', 'USD', 5000, 'del-idem-1163')$q$, 'CD123');
select pg_temp.expect_error($q$insert into public.deliveries (shop_id, order_id, method, requested_by_type, currency, cod_amount_minor, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000116a1', 'courier', 'merchant', 'PKR', 5000, 'del-idem-1164')$q$, '23514');
select pg_temp.expect_error($q$insert into public.deliveries (shop_id, order_id, method, requested_by_type, currency, cod_amount_minor, assignee_user_id, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000116a1', 'own_rider', 'merchant', 'PKR', 5000, 'cccccccc-cccc-4ccc-8ccc-cccccccc0116', 'del-idem-1165')$q$, 'CD123');
select pg_temp.expect_error($q$insert into public.deliveries (shop_id, order_id, method, requested_by_type, currency, cod_amount_minor, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000116a1', 'own_rider', 'system', 'PKR', 5000, 'del-idem-1166')$q$, 'CD123');
insert into public.deliveries (id, shop_id, order_id, method, requested_by_type, currency, cod_amount_minor, idempotency_key)
values ('a0000000-0000-4000-8000-0000000116d1', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000116a1', 'own_rider', 'merchant', 'PKR', 5000, 'del-idem-1167');
-- one active delivery per order
select pg_temp.expect_error($q$insert into public.deliveries (shop_id, order_id, method, requested_by_type, currency, cod_amount_minor, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000116a1', 'own_rider', 'merchant', 'PKR', 5000, 'del-idem-1168')$q$, '23505');
do $$
begin
  if (select requested_by from public.deliveries where id = 'a0000000-0000-4000-8000-0000000116d1') is distinct from 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0116'::uuid then raise exception 'the trigger must record who opened it'; end if;
  if (select count(*) from public.delivery_events where delivery_id = 'a0000000-0000-4000-8000-0000000116d1' and to_status = 'requested') <> 1 then raise exception 'one opening event expected'; end if;
end $$;
reset role;

-- the AI and an actor that is not said open nothing and change nothing
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$insert into public.deliveries (shop_id, order_id, method, requested_by_type, currency, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000116a2', 'own_rider', 'system', 'PKR', 'del-idem-1169')$q$, 'CD123');
select pg_temp.expect_error($q$update public.deliveries set status = 'cancelled', status_reason = 'x', version = 2 where id = 'a0000000-0000-4000-8000-0000000116d1'$q$, 'CD125');
select set_config('app.actor_type', 'none', true);
select pg_temp.expect_error($q$update public.deliveries set status = 'cancelled', status_reason = 'x', version = 2 where id = 'a0000000-0000-4000-8000-0000000116d1'$q$, 'CD125');
reset role;

-- 2. Assignment ---------------------------------------------------------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0116', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
-- the owner is not a rider; a user outside the shop is not a rider; no rider at all
select pg_temp.expect_error($q$update public.deliveries set status = 'assigned', assignee_user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0116', version = 2 where id = 'a0000000-0000-4000-8000-0000000116d1'$q$, 'CD131');
select pg_temp.expect_error($q$update public.deliveries set status = 'assigned', assignee_user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0116', version = 2 where id = 'a0000000-0000-4000-8000-0000000116d1'$q$, 'CD131');
select pg_temp.expect_error($q$update public.deliveries set status = 'assigned', version = 2 where id = 'a0000000-0000-4000-8000-0000000116d1'$q$, 'CD131');
select pg_temp.expect_error($q$update public.deliveries set status = 'picked_up', version = 2 where id = 'a0000000-0000-4000-8000-0000000116d1'$q$, 'CD129');
select pg_temp.expect_error($q$update public.deliveries set status = 'assigned', assignee_user_id = 'cccccccc-cccc-4ccc-8ccc-cccccccc0116' where id = 'a0000000-0000-4000-8000-0000000116d1'$q$, 'CD128');
update public.deliveries set status = 'assigned', assignee_user_id = 'cccccccc-cccc-4ccc-8ccc-cccccccc0116', version = 2 where id = 'a0000000-0000-4000-8000-0000000116d1';
-- the rider is chosen once
select pg_temp.expect_error($q$update public.deliveries set assignee_user_id = 'dddddddd-dddd-4ddd-8ddd-dddddddd0116', status = 'picked_up', version = 3 where id = 'a0000000-0000-4000-8000-0000000116d1'$q$, 'CD126');
reset role;

-- 3. The rider's work --------------------------------------------------------------------------------------------------------------------------------
-- another rider cannot even see it (row security hides the row: no error, nothing changes)
set local role app_api;
select set_config('app.user_id', 'dddddddd-dddd-4ddd-8ddd-dddddddd0116', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
do $$
begin
  if (select count(*) from public.deliveries) <> 0 then raise exception 'a rider sees only deliveries assigned to him'; end if;
end $$;
reset role;
-- through the worker role the trigger itself refuses another rider
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
select set_config('app.user_id', 'dddddddd-dddd-4ddd-8ddd-dddddddd0116', true);
select pg_temp.expect_error($q$update public.deliveries set status = 'picked_up', version = 3 where id = 'a0000000-0000-4000-8000-0000000116d1'$q$, 'CD130');
reset role;

set local role app_api;
select set_config('app.user_id', 'cccccccc-cccc-4ccc-8ccc-cccccccc0116', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
do $$
begin
  if (select count(*) from public.deliveries) <> 1 then raise exception 'the rider sees the delivery assigned to him'; end if;
end $$;
-- steps cannot be skipped; the rider cannot cancel or assign; no delivery with cash due without the cash
select pg_temp.expect_error($q$update public.deliveries set status = 'in_transit', version = 3 where id = 'a0000000-0000-4000-8000-0000000116d1'$q$, 'CD129');
select pg_temp.expect_error($q$update public.deliveries set status = 'cancelled', status_reason = 'x', version = 3 where id = 'a0000000-0000-4000-8000-0000000116d1'$q$, 'CD129');
update public.deliveries set status = 'picked_up', version = 3 where id = 'a0000000-0000-4000-8000-0000000116d1';
update public.deliveries set status = 'in_transit', version = 4 where id = 'a0000000-0000-4000-8000-0000000116d1';
select pg_temp.expect_error($q$update public.deliveries set status = 'delivered', version = 5 where id = 'a0000000-0000-4000-8000-0000000116d1'$q$, 'CD132');
-- the cash is recorded once, while the goods are on the way
update public.deliveries set cod_collected_minor = 4800, version = 5 where id = 'a0000000-0000-4000-8000-0000000116d1';
do $$
begin
  if (select cod_collected_at from public.deliveries where id = 'a0000000-0000-4000-8000-0000000116d1') is null then raise exception 'the trigger writes the time of the cash record'; end if;
end $$;
select pg_temp.expect_error($q$update public.deliveries set cod_collected_minor = 5000, version = 6 where id = 'a0000000-0000-4000-8000-0000000116d1'$q$, 'CD134');
select pg_temp.expect_error($q$update public.deliveries set cod_settled_at = now(), version = 6 where id = 'a0000000-0000-4000-8000-0000000116d1'$q$, 'CD132');
update public.deliveries set status = 'delivered', version = 6 where id = 'a0000000-0000-4000-8000-0000000116d1';
-- a delivered delivery is final; only the merchant settles the cash, once
select pg_temp.expect_error($q$update public.deliveries set status = 'failed', failure_reason_code = 'other', version = 7 where id = 'a0000000-0000-4000-8000-0000000116d1'$q$, 'CD127');
select pg_temp.expect_error($q$update public.deliveries set cod_settled_at = now(), version = 7 where id = 'a0000000-0000-4000-8000-0000000116d1'$q$, 'CD132');
reset role;

set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0116', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
update public.deliveries set cod_settled_at = now(), version = 7 where id = 'a0000000-0000-4000-8000-0000000116d1';
select pg_temp.expect_error($q$update public.deliveries set cod_settled_at = now(), version = 8 where id = 'a0000000-0000-4000-8000-0000000116d1'$q$, 'CD127');
do $$
declare d public.deliveries;
begin
  select * into d from public.deliveries where id = 'a0000000-0000-4000-8000-0000000116d1';
  if d.cod_settled_at is null or d.cod_collected_minor <> 4800 or d.status <> 'delivered' then raise exception 'delivered, cash 4800 recorded and settled expected'; end if;
  if (select count(*) from public.delivery_events where delivery_id = d.id) <> 5 then raise exception 'opening, assigned, picked_up, in_transit, delivered = 5 events'; end if;
end $$;
reset role;

-- 4. A failure and the goods back -------------------------------------------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0116', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
insert into public.deliveries (id, shop_id, order_id, method, requested_by_type, currency, idempotency_key)
values ('a0000000-0000-4000-8000-0000000116d2', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000116a2', 'own_rider', 'merchant', 'PKR', 'del-idem-1170');
update public.deliveries set status = 'assigned', assignee_user_id = 'cccccccc-cccc-4ccc-8ccc-cccccccc0116', version = 2 where id = 'a0000000-0000-4000-8000-0000000116d2';
reset role;
set local role app_api;
select set_config('app.user_id', 'cccccccc-cccc-4ccc-8ccc-cccccccc0116', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
update public.deliveries set status = 'picked_up', version = 3 where id = 'a0000000-0000-4000-8000-0000000116d2';
select pg_temp.expect_error($q$update public.deliveries set status = 'failed', version = 4 where id = 'a0000000-0000-4000-8000-0000000116d2'$q$, 'CD133');
update public.deliveries set status = 'failed', failure_reason_code = 'customer_unreachable', version = 4 where id = 'a0000000-0000-4000-8000-0000000116d2';
-- `failed` can only become `returned`, by the merchant
select pg_temp.expect_error($q$update public.deliveries set status = 'returned', version = 5 where id = 'a0000000-0000-4000-8000-0000000116d2'$q$, 'CD129');
reset role;
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0116', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
update public.deliveries set status = 'returned', version = 5 where id = 'a0000000-0000-4000-8000-0000000116d2';
do $$
begin
  if (select attempts from public.deliveries where id = 'a0000000-0000-4000-8000-0000000116d2') <> 1 then raise exception 'one failed attempt expected'; end if;
end $$;
-- the goods are back: a new delivery of the same order may be opened, a cancellation needs a reason
insert into public.deliveries (id, shop_id, order_id, method, requested_by_type, currency, idempotency_key)
values ('a0000000-0000-4000-8000-0000000116d3', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000116a2', 'own_rider', 'merchant', 'PKR', 'del-idem-1171');
select pg_temp.expect_error($q$update public.deliveries set status = 'cancelled', version = 2 where id = 'a0000000-0000-4000-8000-0000000116d3'$q$, 'CD133');
update public.deliveries set status = 'cancelled', status_reason = 'customer cancelled', version = 2 where id = 'a0000000-0000-4000-8000-0000000116d3';
reset role;

-- 5. A courier delivery is moved by the system --------------------------------------------------------------------------------------------------------
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'system', true);
insert into public.deliveries (id, shop_id, order_id, method, courier_key, requested_by_type, currency, idempotency_key)
values ('a0000000-0000-4000-8000-0000000116d4', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000116a2', 'courier', 'some_courier', 'system', 'PKR', 'del-idem-1172');
update public.deliveries set tracking_number = 'TRK-1', external_shipment_id = 'EXT-1', version = 2 where id = 'a0000000-0000-4000-8000-0000000116d4';
update public.deliveries set status = 'assigned', version = 3 where id = 'a0000000-0000-4000-8000-0000000116d4';
-- tracking data is written once
select pg_temp.expect_error($q$update public.deliveries set tracking_number = 'TRK-2', version = 4 where id = 'a0000000-0000-4000-8000-0000000116d4'$q$, 'CD134');
update public.deliveries set status = 'delivered', version = 4 where id = 'a0000000-0000-4000-8000-0000000116d4';
select pg_temp.expect_error($q$update public.deliveries set status = 'failed', failure_reason_code = 'other', version = 5 where id = 'a0000000-0000-4000-8000-0000000116d4'$q$, 'CD127');
reset role;

-- the merchant does not move a courier delivery
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'system', true);
insert into public.deliveries (id, shop_id, order_id, method, courier_key, requested_by_type, currency, cod_amount_minor, idempotency_key)
values ('a0000000-0000-4000-8000-0000000116d5', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000116a1', 'courier', 'some_courier', 'system', 'PKR', 5000, 'del-idem-1173');
select set_config('app.actor_type', 'user', true);
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0116', true);
select pg_temp.expect_error($q$update public.deliveries set status = 'assigned', version = 2 where id = 'a0000000-0000-4000-8000-0000000116d5'$q$, 'CD129');
reset role;

-- 6. Another shop sees none of it, and nobody can write the history ----------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0116', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
select set_config('app.actor_type', 'user', true);
do $$
begin
  if (select count(*) from public.deliveries) <> 0 or (select count(*) from public.delivery_events) <> 0 then raise exception 'shop B must not see the deliveries of shop A'; end if;
end $$;
select pg_temp.expect_error($q$update public.delivery_events set reason = 'x'$q$, '42501');
select pg_temp.expect_error($q$delete from public.deliveries$q$, '42501');
reset role;

rollback;
