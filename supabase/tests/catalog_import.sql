-- Phase 14: checks for the import batch history (migration 12). Run by hand against a LOCAL Supabase database after the
-- twelve migrations: psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/catalog_import.sql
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
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a14@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b14@example.test');
insert into public.profiles (user_id) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test14', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test14', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);

insert into public.catalog_import_batches (shop_id, import_id, batch_no, source, file_name, category_key, product_status, rows_received, products_created, variants_created)
values (current_setting('test.shop_a')::uuid, '11111111-1111-4111-8111-111111111111', 1, 'csv', 'products.csv', 'general', 'active', 10, 4, 6);

-- the same batch cannot be recorded twice (this is the idempotency key)
select pg_temp.expect_error($q$insert into public.catalog_import_batches (shop_id, import_id, batch_no, source, category_key, product_status, rows_received)
  values (current_setting('test.shop_a')::uuid, '11111111-1111-4111-8111-111111111111', 1, 'csv', 'general', 'active', 1)$q$, '23505');
-- another batch of the same file is fine
insert into public.catalog_import_batches (shop_id, import_id, batch_no, source, category_key, product_status, rows_received)
values (current_setting('test.shop_a')::uuid, '11111111-1111-4111-8111-111111111111', 2, 'xlsx', 'general', 'draft', 500);

-- checks
select pg_temp.expect_error($q$insert into public.catalog_import_batches (shop_id, import_id, batch_no, source, category_key, product_status, rows_received) values (current_setting('test.shop_a')::uuid, gen_random_uuid(), 0, 'csv', 'general', 'active', 1)$q$, '23514');
select pg_temp.expect_error($q$insert into public.catalog_import_batches (shop_id, import_id, batch_no, source, category_key, product_status, rows_received) values (current_setting('test.shop_a')::uuid, gen_random_uuid(), 1, 'pdf', 'general', 'active', 1)$q$, '23514');
select pg_temp.expect_error($q$insert into public.catalog_import_batches (shop_id, import_id, batch_no, source, category_key, product_status, rows_received) values (current_setting('test.shop_a')::uuid, gen_random_uuid(), 1, 'csv', 'general', 'deleted', 1)$q$, '23514');
select pg_temp.expect_error($q$insert into public.catalog_import_batches (shop_id, import_id, batch_no, source, category_key, product_status, rows_received) values (current_setting('test.shop_a')::uuid, gen_random_uuid(), 1, 'csv', 'general', 'active', 501)$q$, '23514');
select pg_temp.expect_error($q$insert into public.catalog_import_batches (shop_id, import_id, batch_no, source, category_key, product_status, rows_received) values (current_setting('test.shop_a')::uuid, gen_random_uuid(), 1, 'csv', 'spaceships', 'active', 1)$q$, '23503');
select pg_temp.expect_error($q$insert into public.catalog_import_batches (shop_id, import_id, batch_no, source, category_key, product_status, rows_received, errors) values (current_setting('test.shop_a')::uuid, gen_random_uuid(), 1, 'csv', 'general', 'active', 1, '{}')$q$, '23514');
select pg_temp.expect_error($q$insert into public.catalog_import_batches (shop_id, import_id, batch_no, source, category_key, product_status, rows_received, errors) values (current_setting('test.shop_a')::uuid, gen_random_uuid(), 1, 'csv', 'general', 'active', 1, jsonb_build_array(repeat('x', 17000)))$q$, '23514');
-- append only
select pg_temp.expect_error($q$update public.catalog_import_batches set rows_received = 1$q$, '42501');
select pg_temp.expect_error($q$delete from public.catalog_import_batches$q$, '42501');
-- only a person imports
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$insert into public.catalog_import_batches (shop_id, import_id, batch_no, source, category_key, product_status, rows_received) values (current_setting('test.shop_a')::uuid, gen_random_uuid(), 1, 'csv', 'general', 'active', 1)$q$, 'CD020');
select set_config('app.actor_type', 'user', true);
reset role;

-- isolation between shops
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
select set_config('app.actor_type', 'user', true);
do $$ begin
  if (select count(*) from public.catalog_import_batches) <> 0 then raise exception 'shop B sees import batches of shop A'; end if;
end $$;
select pg_temp.expect_error($q$insert into public.catalog_import_batches (shop_id, import_id, batch_no, source, category_key, product_status, rows_received) values (current_setting('test.shop_a')::uuid, gen_random_uuid(), 1, 'csv', 'general', 'active', 1)$q$, '42501');
-- the same import id may be used by another shop (the key includes the shop)
insert into public.catalog_import_batches (shop_id, import_id, batch_no, source, category_key, product_status, rows_received)
values (current_setting('test.shop_b')::uuid, '11111111-1111-4111-8111-111111111111', 1, 'csv', 'general', 'active', 1);
reset role;

-- the job role reads and never writes
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
do $$ begin
  if (select count(*) from public.catalog_import_batches) <> 2 then raise exception 'job role cannot read import batches'; end if;
end $$;
select pg_temp.expect_error($q$insert into public.catalog_import_batches (shop_id, import_id, batch_no, source, category_key, product_status, rows_received) values (current_setting('test.shop_a')::uuid, gen_random_uuid(), 1, 'csv', 'general', 'active', 1)$q$, '42501');
reset role;

rollback;
