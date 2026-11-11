-- Phase 15: checks for inventory (migration 13). Run by hand against a LOCAL Supabase database after the thirteen migrations:
-- psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/inventory.sql
-- One transaction, rolled back. Written without a database: NOT run (owner testing policy: tests run at the final stage).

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

insert into auth.users (id, aud, role, email)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a15@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b15@example.test');
insert into public.profiles (user_id) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test15', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test15', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- one piece variant and one kilogram variant in shop A, one piece variant in shop B
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
insert into public.products (id, shop_id, name) values ('a0000000-0000-4000-8000-000000000001', current_setting('test.shop_a')::uuid, 'Shirt');
insert into public.product_variants (id, shop_id, product_id, name, price_minor)
values ('a1000000-0000-4000-8000-000000000001', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000001', 'M', 100000);
insert into public.products (id, shop_id, name, category_key) values ('a0000000-0000-4000-8000-000000000002', current_setting('test.shop_a')::uuid, 'Rice', 'grocery');
insert into public.product_variants (id, shop_id, product_id, name, price_minor, unit_code, quantity_step, min_quantity)
values ('a1000000-0000-4000-8000-000000000002', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000002', '1 kg', 30000, 'kg', 0.25, 0.25);
reset role;
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
select set_config('app.actor_type', 'user', true);
insert into public.products (id, shop_id, name) values ('b0000000-0000-4000-8000-000000000001', current_setting('test.shop_b')::uuid, 'Hat');
insert into public.product_variants (id, shop_id, product_id, name, price_minor)
values ('b1000000-0000-4000-8000-000000000001', current_setting('test.shop_b')::uuid, 'b0000000-0000-4000-8000-000000000001', 'One size', 50000);
reset role;

set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);

-- levels: created at zero, then stocked
insert into public.inventory_levels (shop_id, variant_id) values (current_setting('test.shop_a')::uuid, 'a1000000-0000-4000-8000-000000000001');
update public.inventory_levels set on_hand = 5 where variant_id = 'a1000000-0000-4000-8000-000000000001';
do $$ begin
  if (select available from public.inventory_levels where variant_id = 'a1000000-0000-4000-8000-000000000001') <> 5 then raise exception 'available must be on_hand - reserved'; end if;
  if (select version from public.inventory_levels where variant_id = 'a1000000-0000-4000-8000-000000000001') <> 2 then raise exception 'version must go up on every change'; end if;
end $$;

-- the database refuses overselling and negative stock
select pg_temp.expect_error($q$update public.inventory_levels set reserved = 6 where variant_id = 'a1000000-0000-4000-8000-000000000001'$q$, '23514');
select pg_temp.expect_error($q$update public.inventory_levels set on_hand = -1 where variant_id = 'a1000000-0000-4000-8000-000000000001'$q$, '23514');
select pg_temp.expect_error($q$update public.inventory_levels set on_hand = 2.5 where variant_id = 'a1000000-0000-4000-8000-000000000001'$q$, '23514');

-- the conditional reserve statement used by the code: the last unit goes to one caller only
update public.inventory_levels set reserved = reserved + 5 where shop_id = current_setting('test.shop_a')::uuid and variant_id = 'a1000000-0000-4000-8000-000000000001' and on_hand - reserved >= 5;
do $$ declare n int; begin
  update public.inventory_levels set reserved = reserved + 1 where shop_id = current_setting('test.shop_a')::uuid and variant_id = 'a1000000-0000-4000-8000-000000000001' and on_hand - reserved >= 1;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'a second reserve must touch no row when nothing is available'; end if;
end $$;
update public.inventory_levels set reserved = 0 where variant_id = 'a1000000-0000-4000-8000-000000000001';

-- fractions: allowed for kilograms, refused for pieces
insert into public.inventory_levels (shop_id, variant_id, on_hand) values (current_setting('test.shop_a')::uuid, 'a1000000-0000-4000-8000-000000000002', 2.25);
select pg_temp.expect_error($q$insert into public.stock_reservations (shop_id, variant_id, order_id, quantity) values (current_setting('test.shop_a')::uuid, 'a1000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 1.5)$q$, '23514');
insert into public.stock_reservations (shop_id, variant_id, order_id, quantity) values (current_setting('test.shop_a')::uuid, 'a1000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 0.5);

-- reservations: one live hold per order and variant; quantity above zero; status and finished_at agree
select pg_temp.expect_error($q$insert into public.stock_reservations (shop_id, variant_id, order_id, quantity) values (current_setting('test.shop_a')::uuid, 'a1000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 0.25)$q$, '23505');
select pg_temp.expect_error($q$insert into public.stock_reservations (shop_id, variant_id, order_id, quantity) values (current_setting('test.shop_a')::uuid, 'a1000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002', 0)$q$, '23514');
select pg_temp.expect_error($q$update public.stock_reservations set status = 'released' where order_id = '10000000-0000-4000-8000-000000000001'$q$, '23514');
update public.stock_reservations set status = 'released', finished_at = now(), release_reason = 'test' where order_id = '10000000-0000-4000-8000-000000000001' and status = 'active';
-- after it ended, the same order may hold again
insert into public.stock_reservations (shop_id, variant_id, order_id, quantity) values (current_setting('test.shop_a')::uuid, 'a1000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 0.5);
-- quantity, order and variant never change
select pg_temp.expect_error($q$update public.stock_reservations set quantity = 1$q$, '42501');
select pg_temp.expect_error($q$update public.stock_reservations set order_id = '10000000-0000-4000-8000-000000000009'$q$, '42501');
select pg_temp.expect_error($q$delete from public.stock_reservations$q$, '42501');

-- ledger: written once, a repeated key is refused, never changed, never deleted
insert into public.inventory_movements (shop_id, variant_id, reason, delta_on_hand, on_hand_after, reserved_after, source, idempotency_key)
values (current_setting('test.shop_a')::uuid, 'a1000000-0000-4000-8000-000000000001', 'restock', 5, 5, 0, 'user', 'adjust:11111111-1111-4111-8111-111111111111');
select pg_temp.expect_error($q$insert into public.inventory_movements (shop_id, variant_id, reason, delta_on_hand, on_hand_after, reserved_after, source, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a1000000-0000-4000-8000-000000000001', 'restock', 5, 10, 0, 'user', 'adjust:11111111-1111-4111-8111-111111111111')$q$, '23505');
select pg_temp.expect_error($q$insert into public.inventory_movements (shop_id, variant_id, reason, on_hand_after, reserved_after, source, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a1000000-0000-4000-8000-000000000001', 'restock', 5, 0, 'user', 'adjust:zero-change')$q$, '23514');
select pg_temp.expect_error($q$insert into public.inventory_movements (shop_id, variant_id, reason, delta_on_hand, on_hand_after, reserved_after, source, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a1000000-0000-4000-8000-000000000001', 'theft', 1, 6, 0, 'user', 'adjust:bad-reason')$q$, '23514');
select pg_temp.expect_error($q$insert into public.inventory_movements (shop_id, variant_id, reason, delta_on_hand, on_hand_after, reserved_after, source, idempotency_key) values (current_setting('test.shop_a')::uuid, 'a1000000-0000-4000-8000-000000000001', 'restock', 1, 6, 0, 'user', 'short')$q$, '23514');
select pg_temp.expect_error($q$update public.inventory_movements set note = 'x'$q$, '42501');
select pg_temp.expect_error($q$delete from public.inventory_movements$q$, '42501');

-- shop B cannot be touched: a row for another shop is refused by the policy, and a variant of another shop by the foreign key
select pg_temp.expect_error($q$insert into public.inventory_levels (shop_id, variant_id) values (current_setting('test.shop_b')::uuid, 'b1000000-0000-4000-8000-000000000001')$q$, '42501');
select pg_temp.expect_error($q$insert into public.inventory_levels (shop_id, variant_id) values (current_setting('test.shop_a')::uuid, 'b1000000-0000-4000-8000-000000000001')$q$, '23503');
select pg_temp.expect_error($q$insert into public.inventory_movements (shop_id, variant_id, reason, delta_on_hand, on_hand_after, reserved_after, source, idempotency_key) values (current_setting('test.shop_a')::uuid, 'b1000000-0000-4000-8000-000000000001', 'restock', 1, 1, 0, 'user', 'adjust:cross-shop-1')$q$, '23503');
reset role;

-- shop B starts with nothing and sees none of shop A's rows; its own key space is separate
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
select set_config('app.actor_type', 'user', true);
do $$ begin
  if (select count(*) from public.inventory_levels) <> 0 then raise exception 'shop B sees stock levels of shop A'; end if;
  if (select count(*) from public.stock_reservations) <> 0 then raise exception 'shop B sees reservations of shop A'; end if;
  if (select count(*) from public.inventory_movements) <> 0 then raise exception 'shop B sees the ledger of shop A'; end if;
end $$;
insert into public.inventory_levels (shop_id, variant_id, on_hand) values (current_setting('test.shop_b')::uuid, 'b1000000-0000-4000-8000-000000000001', 1);
insert into public.inventory_movements (shop_id, variant_id, reason, delta_on_hand, on_hand_after, reserved_after, source, idempotency_key)
values (current_setting('test.shop_b')::uuid, 'b1000000-0000-4000-8000-000000000001', 'restock', 1, 1, 0, 'user', 'adjust:11111111-1111-4111-8111-111111111111');
reset role;

-- the signed-in client role and the anonymous role have no access to stock at all
set local role authenticated;
select pg_temp.expect_error($q$select * from public.inventory_levels$q$, '42501');
select pg_temp.expect_error($q$select * from public.stock_reservations$q$, '42501');
select pg_temp.expect_error($q$select * from public.inventory_movements$q$, '42501');
reset role;
set local role anon;
select pg_temp.expect_error($q$select * from public.inventory_levels$q$, '42501');
reset role;

-- the job role (expiry job, phase 18) can read and move stock in its own shop only
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'system', true);
do $$ begin
  if (select count(*) from public.inventory_levels) <> 2 then raise exception 'job role cannot read levels of its shop'; end if;
end $$;
update public.stock_reservations set status = 'expired', finished_at = now(), release_reason = 'hold time ended' where status = 'active';
reset role;

-- the nightly check: levels agree with the ledger and the live holds, or this query lists the variant
do $$ declare n int; begin
  select count(*) into n from public.inventory_levels l
   where l.shop_id = current_setting('test.shop_b')::uuid
     and (l.on_hand <> coalesce((select sum(m.delta_on_hand) from public.inventory_movements m where m.shop_id = l.shop_id and m.variant_id = l.variant_id), 0));
  if n <> 0 then raise exception 'shop B level and ledger disagree'; end if;
end $$;

rollback;
