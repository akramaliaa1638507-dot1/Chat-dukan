-- Phase 16: checks for the public catalog page (migration 14). Run by hand against a LOCAL Supabase database after the fourteen migrations:
-- psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/public_catalog.sql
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
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a16@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b16@example.test');
insert into public.profiles (user_id) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

-- shop A and shop C belong to user A, shop B to user B. All start in status onboarding with the page off.
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test16', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('test.shop_c', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop C', 'shop-c-test16', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test16', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- A and B are made active the way onboarding would do it (shop C stays in onboarding).
update public.shops set status = 'active' where id in (current_setting('test.shop_a')::uuid, current_setting('test.shop_b')::uuid);

-- ---------------------------------------------------------------- 1. the page is private by default
set local role app_api;
select set_config('app.user_id', '', true);
select set_config('app.shop_id', '', true);
select set_config('app.actor_type', 'system', true);
do $$ begin
  if exists (select 1 from private.public_catalog_shop('shop-a-test16')) then raise exception 'a shop with the page off must not be found'; end if;
  if exists (select 1 from private.public_catalog_shop('shop-b-test16')) then raise exception 'a shop with the page off must not be found (B)'; end if;
end $$;
reset role;

-- ---------------------------------------------------------------- 2. turning it on: who may, and when
set local role app_api;
select set_config('app.actor_type', 'user', true);

-- shop C is still in onboarding: CD042
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_c'), true);
select pg_temp.expect_error(format('select private.set_catalog_enabled(%L, true)', current_setting('test.shop_c')), 'CD042');

-- the request context must match: shop id of another shop than the transaction's
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select pg_temp.expect_error(format('select private.set_catalog_enabled(%L, true)', current_setting('test.shop_b')), '42501');

-- user B is not a member of shop A: refused even though the context names shop A
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select pg_temp.expect_error(format('select private.set_catalog_enabled(%L, true)', current_setting('test.shop_a')), '42501');

-- no signed-in person at all
select set_config('app.user_id', '', true);
select pg_temp.expect_error(format('select private.set_catalog_enabled(%L, true)', current_setting('test.shop_a')), '42501');

-- an AI agent (or a job) can never publish a shop's prices
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error(format('select private.set_catalog_enabled(%L, true)', current_setting('test.shop_a')), 'CD020');
select set_config('app.actor_type', 'system', true);
select pg_temp.expect_error(format('select private.set_catalog_enabled(%L, true)', current_setting('test.shop_a')), 'CD020');
select set_config('app.actor_type', 'user', true);

-- the owner of the active shop A turns it on: the answer is the previous value, then true on a repeat
do $$
declare v_prev boolean;
begin
  v_prev := private.set_catalog_enabled(current_setting('test.shop_a')::uuid, true);
  if v_prev is distinct from false then raise exception 'first call must report the previous value false, got %', v_prev; end if;
  v_prev := private.set_catalog_enabled(current_setting('test.shop_a')::uuid, true);
  if v_prev is distinct from true then raise exception 'repeat must report the previous value true, got %', v_prev; end if;
end $$;
reset role;

-- ---------------------------------------------------------------- 3. what a visitor can find
set local role app_api;
select set_config('app.user_id', '', true);
select set_config('app.shop_id', '', true);
select set_config('app.actor_type', 'system', true);
do $$
declare r record;
begin
  select * into r from private.public_catalog_shop('shop-a-test16');
  if r.shop_id is distinct from current_setting('test.shop_a')::uuid then raise exception 'shop A must be found by its slug'; end if;
  if r.name <> 'Shop A' or r.currency <> 'PKR' or r.language <> 'ur' then raise exception 'unexpected public fields: %', r; end if;
  -- shop B never turned the page on
  if exists (select 1 from private.public_catalog_shop('shop-b-test16')) then raise exception 'shop B must not be found'; end if;
  -- only an exact, well formed slug matches (no case folding, no spaces, no wildcards, no empty input)
  if exists (select 1 from private.public_catalog_shop('Shop-A-Test16')) then raise exception 'upper case must not match'; end if;
  if exists (select 1 from private.public_catalog_shop('shop-a-test16 ')) then raise exception 'a trailing space must not match'; end if;
  if exists (select 1 from private.public_catalog_shop('shop-a-test1%')) then raise exception 'a wildcard must not match'; end if;
  if exists (select 1 from private.public_catalog_shop('')) then raise exception 'empty must not match'; end if;
  if exists (select 1 from private.public_catalog_shop(null)) then raise exception 'null must not match'; end if;
  -- the function returns exactly the four public columns
  if (select count(*) from jsonb_object_keys(to_jsonb(r))) <> 4 then raise exception 'the public lookup must return exactly four columns'; end if;
end $$;
reset role;

-- ---------------------------------------------------------------- 4. a suspended shop disappears, and turning off always works
update public.shops set status = 'suspended' where id = current_setting('test.shop_a')::uuid;
set local role app_api;
select set_config('app.actor_type', 'system', true);
do $$ begin
  if exists (select 1 from private.public_catalog_shop('shop-a-test16')) then raise exception 'a suspended shop must not be found'; end if;
end $$;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
-- turning on again is refused while suspended, turning off is allowed
select pg_temp.expect_error(format('select private.set_catalog_enabled(%L, true)', current_setting('test.shop_a')), 'CD042');
select private.set_catalog_enabled(current_setting('test.shop_a')::uuid, false);
reset role;
update public.shops set status = 'active' where id = current_setting('test.shop_a')::uuid;
set local role app_api;
select set_config('app.actor_type', 'system', true);
do $$ begin
  if exists (select 1 from private.public_catalog_shop('shop-a-test16')) then raise exception 'after turning the page off the shop must not be found'; end if;
end $$;
reset role;

-- ---------------------------------------------------------------- 5. grants
-- The backend role cannot write shops directly (only through the function), and nobody but app_api may call either function.
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select pg_temp.expect_error(format('update public.shops set catalog_enabled = true where id = %L', current_setting('test.shop_a')), '42501');
reset role;

set local role anon;
select pg_temp.expect_error($$select * from private.public_catalog_shop('shop-a-test16')$$, '42501');
reset role;
set local role authenticated;
select pg_temp.expect_error($$select * from private.public_catalog_shop('shop-a-test16')$$, '42501');
select pg_temp.expect_error(format('select private.set_catalog_enabled(%L, true)', current_setting('test.shop_a')), '42501');
reset role;
set local role app_worker;
select pg_temp.expect_error($$select * from private.public_catalog_shop('shop-a-test16')$$, '42501');
reset role;

-- ---------------------------------------------------------------- 6. what the page may read: only active products with an active variant, through RLS
-- Same predicate as the list query of backend/src/modules/public-catalog/repo.ts. Keep the two in step.
-- Products are human-only tables (migration 10): the setup below acts as a person.
select set_config('app.actor_type', 'user', true);
insert into public.products (id, shop_id, name, status) values
  ('a0000000-0000-4000-8000-000000000001', current_setting('test.shop_a')::uuid, 'Offered', 'active'),
  ('a0000000-0000-4000-8000-000000000002', current_setting('test.shop_a')::uuid, 'Draft', 'draft'),
  ('a0000000-0000-4000-8000-000000000003', current_setting('test.shop_a')::uuid, 'Archived', 'archived'),
  ('a0000000-0000-4000-8000-000000000004', current_setting('test.shop_a')::uuid, 'No active variant', 'active');
insert into public.product_variants (id, shop_id, product_id, name, price_minor, status) values
  ('a1000000-0000-4000-8000-000000000001', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000001', 'M', 100000, 'active'),
  ('a1000000-0000-4000-8000-000000000002', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000001', 'Old', 90000, 'archived'),
  ('a1000000-0000-4000-8000-000000000003', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000002', 'D', 100000, 'active'),
  ('a1000000-0000-4000-8000-000000000004', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000003', 'R', 100000, 'active'),
  ('a1000000-0000-4000-8000-000000000005', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-000000000004', 'Z', 100000, 'archived');
insert into public.products (id, shop_id, name, status) values
  ('b0000000-0000-4000-8000-000000000001', current_setting('test.shop_b')::uuid, 'B offered', 'active');
insert into public.product_variants (id, shop_id, product_id, name, price_minor) values
  ('b1000000-0000-4000-8000-000000000001', current_setting('test.shop_b')::uuid, 'b0000000-0000-4000-8000-000000000001', 'One size', 50000);
-- stock: 3 on hand, 2 held. The page may only say in stock or not (available 1 >= minimum 1).
insert into public.inventory_levels (shop_id, variant_id, on_hand, reserved) values
  (current_setting('test.shop_a')::uuid, 'a1000000-0000-4000-8000-000000000001', 3, 2);

set local role app_api;
select set_config('app.user_id', '', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'system', true);
do $$
declare v_products integer; v_variants integer; v_in_stock boolean;
begin
  select count(*) into v_products
  from public.products p
  where p.shop_id = current_setting('test.shop_a')::uuid and p.status = 'active'
    and exists (select 1 from public.product_variants x where x.shop_id = p.shop_id and x.product_id = p.id and x.status = 'active');
  if v_products <> 1 then raise exception 'only the offered product must be listed, got %', v_products; end if;

  select count(*), bool_and(coalesce(l.available, 0) >= v.min_quantity) into v_variants, v_in_stock
  from public.product_variants v
  left join public.inventory_levels l on l.shop_id = v.shop_id and l.variant_id = v.id
  where v.shop_id = current_setting('test.shop_a')::uuid and v.product_id = 'a0000000-0000-4000-8000-000000000001' and v.status = 'active';
  if v_variants <> 1 then raise exception 'the archived variant must not be listed, got % variants', v_variants; end if;
  if v_in_stock is distinct from true then raise exception 'available 1 with minimum 1 must count as in stock'; end if;

  -- row level security: with shop A in the context, shop B rows are invisible even without a shop filter
  if exists (select 1 from public.products where name = 'B offered') then raise exception 'shop B product visible in shop A context'; end if;
  if exists (select 1 from public.product_variants where name = 'One size') then raise exception 'shop B variant visible in shop A context'; end if;
end $$;
reset role;

rollback;
