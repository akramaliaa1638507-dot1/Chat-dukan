-- Phase 13: checks for the catalog (products, product_variants), the catalog reference tables and the courier registry.
-- Run by hand against a LOCAL Supabase database, after the ten migrations:
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/catalog.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run
-- (SQLSTATE: 42501 permission or row security, 23514 check, 23505 unique, 23503 foreign key, CD020 not a person).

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
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b@example.test');
insert into public.profiles (user_id) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test13', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test13', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- 1. reference data is there and readable, and nobody writes it through the API -------------------------------------------------
do $$ begin
  if (select count(*) from public.catalog_categories) < 4 then raise exception 'seed categories'; end if;
  if (select count(*) from public.catalog_units where allows_fraction) <> 5 then raise exception 'seed units'; end if;
  if (select count(*) from public.catalog_attribute_defs where category_key = 'mobile_phones') <> 5 then raise exception 'seed attribute defs'; end if;
  if (select count(*) from public.couriers where status = 'planned' and adapter_key is null) <> 2 then raise exception 'seed couriers'; end if;
end $$;
set local role authenticated;
do $$ begin
  if (select count(*) from public.catalog_categories) < 4 then raise exception 'authenticated cannot read categories'; end if;
  if (select count(*) from public.couriers) < 2 then raise exception 'authenticated cannot read couriers'; end if;
end $$;
select pg_temp.expect_error($q$select 1 from public.products$q$, '42501');
reset role;
set local role app_api;
select pg_temp.expect_error($q$insert into public.catalog_categories (key, labels) values ('hacked', '{"en": "x"}')$q$, '42501');
select pg_temp.expect_error($q$update public.couriers set status = 'available'$q$, '42501');
select pg_temp.expect_error($q$delete from public.catalog_units$q$, '42501');
reset role;
set local role anon;
select pg_temp.expect_error($q$select 1 from public.catalog_categories$q$, '42501');
reset role;

-- 2. a new category is only rows (rule A), and the couriers registry refuses a switched-on courier without code (rule B) -----------
insert into public.catalog_categories (key, parent_key, labels, default_unit) values ('sofas', 'general', '{"en": "Sofas"}', 'piece');
insert into public.catalog_attribute_defs (category_key, key, level, value_type, labels, required, constraints)
values ('sofas', 'seats', 'variant', 'integer', '{"en": "Seats"}', true, '{"min": 1, "max": 12}');
select pg_temp.expect_error($q$insert into public.catalog_categories (key, labels) values ('Bad Key', '{"en": "x"}')$q$, '23514');
select pg_temp.expect_error($q$insert into public.catalog_categories (key, labels) values ('nolabel', '{"ur": "x"}')$q$, '23514');
select pg_temp.expect_error($q$insert into public.catalog_categories (key, parent_key, labels) values ('selfparent', 'selfparent', '{"en": "x"}')$q$, '23514'); -- its own parent: the check constraint stops it (23514) before the foreign key is looked at
select pg_temp.expect_error($q$insert into public.catalog_categories (key, parent_key, labels) values ('orphan', 'no_such_parent', '{"en": "x"}')$q$, '23503'); -- a parent that does not exist: the foreign key
select pg_temp.expect_error($q$update public.couriers set status = 'available' where key = 'own_riders'$q$, '23514');
insert into public.couriers (key, name, kind, countries, capabilities, adapter_key, status)
values ('test_provider', 'Test provider', 'api', array['PK'], '{"quote": true}', 'test_provider', 'available');

-- 3. products and variants -----------------------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);

insert into public.products (id, shop_id, name, category_key, attributes, created_by, updated_by)
values ('a0000000-0000-4000-8000-000000000001', current_setting('test.shop_a')::uuid, 'Galaxy A15', 'mobile_phones', '{"brand": "Samsung", "model": "A15"}',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
insert into public.product_variants (shop_id, product_id, name, sku, price_minor, tracking, attributes)
values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000001', '128 GB', 'A15-128', 6500000, 'serial', '{"storage_gb": 128, "condition": "new"}');
-- grocery sold by weight in fractions
insert into public.products (id, shop_id, name, category_key) values ('a0000000-0000-4000-8000-000000000002', current_setting('test.shop_a')::uuid, 'Basmati rice', 'grocery');
insert into public.product_variants (shop_id, product_id, name, price_minor, unit_code, quantity_step, min_quantity)
values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000002', 'Loose', 38000, 'kg', 0.25, 0.5);
-- defaults
do $$ begin
  if (select status from public.products where id = 'a0000000-0000-4000-8000-000000000002') <> 'active' then raise exception 'default status'; end if;
  if (select unit_code || quantity_step::text || tracking from public.product_variants where name = '128 GB') <> 'piece1.0000serial' then raise exception 'variant defaults'; end if;
end $$;

-- checks
select pg_temp.expect_error($q$insert into public.products (shop_id, name) values (current_setting('test.shop_a')::uuid, '   ')$q$, '23514');
select pg_temp.expect_error($q$insert into public.products (shop_id, name, status) values (current_setting('test.shop_a')::uuid, 'x', 'deleted')$q$, '23514');
select pg_temp.expect_error($q$insert into public.products (shop_id, name, category_key) values (current_setting('test.shop_a')::uuid, 'x', 'spaceships')$q$, '23503');
select pg_temp.expect_error($q$insert into public.products (shop_id, name, attributes) values (current_setting('test.shop_a')::uuid, 'x', '[1,2]')$q$, '23514');
select pg_temp.expect_error($q$insert into public.products (shop_id, name, attributes) values (current_setting('test.shop_a')::uuid, 'x', jsonb_build_object('k', repeat('x', 9000)))$q$, '23514');
select pg_temp.expect_error($q$insert into public.product_variants (shop_id, product_id, name, price_minor) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000001', 'free', 0)$q$, '23514');
select pg_temp.expect_error($q$insert into public.product_variants (shop_id, product_id, name, price_minor) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000001', 'huge', 2000000000)$q$, '23514');
select pg_temp.expect_error($q$insert into public.product_variants (shop_id, product_id, name, price_minor, sku) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000001', 'x', 1, 'has space')$q$, '23514');
select pg_temp.expect_error($q$insert into public.product_variants (shop_id, product_id, name, price_minor, quantity_step) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000001', 'x', 1, 0)$q$, '23514');
select pg_temp.expect_error($q$insert into public.product_variants (shop_id, product_id, name, price_minor, unit_code) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000001', 'x', 1, 'furlong')$q$, '23503');
-- pieces take whole quantities only (trigger), kilograms may take fractions
select pg_temp.expect_error($q$insert into public.product_variants (shop_id, product_id, name, price_minor, quantity_step) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000001', 'x', 1, 0.5)$q$, '23514');
select pg_temp.expect_error($q$insert into public.product_variants (shop_id, product_id, name, price_minor, min_quantity) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000001', 'x', 1, 1.5)$q$, '23514');

-- a SKU is unique in the shop, ignoring case
select pg_temp.expect_error($q$insert into public.product_variants (shop_id, product_id, name, price_minor, sku) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000002', 'x', 1, 'a15-128')$q$, '23505');
-- several variants without a SKU are fine
insert into public.product_variants (shop_id, product_id, name, price_minor) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000002', 'Packed 1 kg', 40000);

-- columns that must not change after creation
select pg_temp.expect_error($q$update public.products set shop_id = current_setting('test.shop_a')::uuid where id = 'a0000000-0000-4000-8000-000000000001'$q$, '42501');
select pg_temp.expect_error($q$update public.product_variants set product_id = 'a0000000-0000-4000-8000-000000000002' where name = '128 GB'$q$, '42501');
-- nothing is ever deleted
select pg_temp.expect_error($q$delete from public.product_variants$q$, '42501');
select pg_temp.expect_error($q$delete from public.products$q$, '42501');
-- allowed edits
update public.products set name = 'Galaxy A15 5G', status = 'archived', updated_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' where id = 'a0000000-0000-4000-8000-000000000001';
update public.product_variants set price_minor = 6400000, status = 'archived' where name = '128 GB';

-- only a person may write (an AI or a job role may not)
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$update public.products set name = 'AI edit' where id = 'a0000000-0000-4000-8000-000000000002'$q$, 'CD020');
select pg_temp.expect_error($q$insert into public.products (shop_id, name) values (current_setting('test.shop_a')::uuid, 'AI product')$q$, 'CD020');
select set_config('app.actor_type', 'user', true);
reset role;

-- 4. isolation between shops ------------------------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
select set_config('app.actor_type', 'user', true);
do $$ begin
  if (select count(*) from public.products) <> 0 then raise exception 'shop B sees products of shop A'; end if;
  if (select count(*) from public.product_variants) <> 0 then raise exception 'shop B sees variants of shop A'; end if;
end $$;
-- shop B cannot write into shop A, nor point its own variant at a product of shop A
select pg_temp.expect_error($q$insert into public.products (shop_id, name) values (current_setting('test.shop_a')::uuid, 'planted')$q$, '42501');
select pg_temp.expect_error($q$insert into public.product_variants (shop_id, product_id, name, price_minor) values (current_setting('test.shop_b')::uuid, 'a0000000-0000-4000-8000-000000000002', 'cross', 1)$q$, '23503');
-- row security hides the rows of shop A, so an update from shop B changes nothing (it is not an error, it finds no row)
do $$
declare n integer;
begin
  update public.products set name = 'hijack' where id = 'a0000000-0000-4000-8000-000000000002';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'shop B changed % product(s) of shop A', n; end if;
end $$;
-- the same SKU in another shop is fine
insert into public.products (id, shop_id, name) values ('b0000000-0000-4000-8000-000000000001', current_setting('test.shop_b')::uuid, 'Own product');
insert into public.product_variants (shop_id, product_id, name, price_minor, sku) values (current_setting('test.shop_b')::uuid, 'b0000000-0000-4000-8000-000000000001', 'Std', 1000, 'A15-128');
reset role;
-- without a shop context nothing is visible
set local role app_api;
select set_config('app.shop_id', '', true);
do $$ begin
  if (select count(*) from public.products) <> 0 then raise exception 'no shop context must show nothing'; end if;
end $$;
reset role;

-- 5. the job role reads but never writes ----------------------------------------------------------------------------------------------
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
-- A job is the 'system' actor. Without a connected store account the actor guard refuses its writes (migration 72).
select set_config('app.actor_type', 'system', true);
do $$ begin
  if (select count(*) from public.products) <> 2 then raise exception 'job role cannot read'; end if;
end $$;
select pg_temp.expect_error($q$update public.products set name = 'x'$q$, 'CD020');
select pg_temp.expect_error($q$insert into public.products (shop_id, name) values (current_setting('test.shop_a')::uuid, 'x')$q$, 'CD020');
reset role;

rollback;
