-- Phase 27-1: checks for product_aliases (migration 29).
-- Run by hand against a LOCAL Supabase database, after all migrations:
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/product_aliases.sql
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
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test29', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test29', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- Shop A: two products, each with one variant.
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
insert into public.products (id, shop_id, name) values
  ('a0000000-0000-4000-8000-000000000001', current_setting('test.shop_a')::uuid, 'Sugar'),
  ('a0000000-0000-4000-8000-000000000002', current_setting('test.shop_a')::uuid, 'Flour');
insert into public.product_variants (id, shop_id, product_id, name, price_minor) values
  ('b0000000-0000-4000-8000-000000000001', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000001', '1 kg', 20000),
  ('b0000000-0000-4000-8000-000000000002', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000002', '1 kg', 15000);

-- 1. a person writes aliases: for a whole product and for one variant
insert into public.product_aliases (shop_id, product_id, alias, language_code, created_by, updated_by)
values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000001', 'cheeni', 'und', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
insert into public.product_aliases (shop_id, product_id, variant_id, alias, language_code)
values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'chini', 'und');
do $$ begin
  if (select count(*) from public.product_aliases) <> 2 then raise exception 'shop A must see its two aliases'; end if;
end $$;

-- 2. the same words for the same target twice (any case): unique
select pg_temp.expect_error($q$insert into public.product_aliases (shop_id, product_id, alias) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000001', 'CHEENI')$q$, '23505');
-- the same words for another product are fine
insert into public.product_aliases (shop_id, product_id, alias) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000002', 'cheeni');

-- 3. rules of the columns
select pg_temp.expect_error($q$insert into public.product_aliases (shop_id, product_id, alias) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000001', '   ')$q$, '23514');
select pg_temp.expect_error($q$insert into public.product_aliases (shop_id, product_id, alias, language_code) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000001', 'x1', 'Bad Code')$q$, '23514');
select pg_temp.expect_error($q$insert into public.product_aliases (shop_id, product_id, alias, source) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000001', 'x2', 'robot')$q$, '23514');
-- a variant of another product cannot be named
select pg_temp.expect_error($q$insert into public.product_aliases (shop_id, product_id, variant_id, alias) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 'x3')$q$, '23503');
-- a product of another shop cannot be named, and a row of another shop cannot be written (row security)
select pg_temp.expect_error($q$insert into public.product_aliases (shop_id, product_id, alias) values (current_setting('test.shop_b')::uuid, 'a0000000-0000-4000-8000-000000000001', 'x4')$q$, '42501');

-- 4. only the allowed columns change, nobody deletes
update public.product_aliases set status = 'archived' where alias = 'chini';
select pg_temp.expect_error($q$update public.product_aliases set shop_id = current_setting('test.shop_b')::uuid where alias = 'cheeni'$q$, '42501');
select pg_temp.expect_error($q$delete from public.product_aliases$q$, '42501');

-- 5. an agent (actor ai) cannot write
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$insert into public.product_aliases (shop_id, product_id, alias) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000001', 'x5')$q$, 'CD020');
do $$ begin
  if (select count(*) from public.product_aliases) < 2 then raise exception 'an agent of shop A must still read aliases'; end if;
end $$;
reset role;

-- 6. shop B sees none of shop A, and the client roles see nothing at all
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
select set_config('app.actor_type', 'user', true);
do $$ begin
  if (select count(*) from public.product_aliases) <> 0 then raise exception 'shop B must not see shop A aliases'; end if;
end $$;
reset role;
set local role authenticated;
select pg_temp.expect_error($q$select 1 from public.product_aliases$q$, '42501');
reset role;
set local role anon;
select pg_temp.expect_error($q$select 1 from public.product_aliases$q$, '42501');
reset role;

rollback;
