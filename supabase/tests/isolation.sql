-- Phase 4B: first cross-tenant and permission checks. Run by hand against a LOCAL Supabase database:
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/isolation.sql
-- It runs inside one transaction and rolls everything back at the end.
-- Written without a database: NOT run yet. Expect to fix small problems on the first run.
-- A failed check raises an exception and stops the script. Success prints the last NOTICE line.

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

-- Two users and two shops (as the migration role) ------------------------------------------------
insert into auth.users (id, aud, role, email)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b@example.test');
insert into public.profiles (user_id) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test01', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test01', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- app_api: user A sees only A's shop, never B's -------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', '', true);
do $$
begin
  if (select count(*) from public.shops) <> 1 then raise exception 'A should see exactly 1 shop'; end if;
  if (select count(*) from public.shops where id = current_setting('test.shop_b')::uuid) <> 0 then raise exception 'A can see shop B'; end if;
  if (select count(*) from public.memberships) <> 1 then raise exception 'A should see exactly 1 membership'; end if;
  if (select count(*) from public.profiles) <> 1 then raise exception 'A should see only own profile'; end if;
end $$;

-- A cannot create a shop in the name of B, cannot insert shops directly, cannot change profile status
select pg_temp.expect_error($q$select private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','X shop','x-shop-test01','PK','ur','PKR','Asia/Karachi')$q$, '42501');
select pg_temp.expect_error($q$insert into public.shops (name, slug, business_country, default_language, default_currency, timezone) values ('Direct','direct-test01','PK','ur','PKR','Asia/Karachi')$q$, '42501');
select pg_temp.expect_error($q$update public.profiles set status = 'disabled'$q$, '42501');
select pg_temp.expect_error($q$insert into public.memberships (shop_id, user_id, role_id) select id, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (select id from public.roles where key='owner') from public.shops limit 1$q$, '42501');
reset role;

-- app_api with NO context sees nothing (fail closed) ---------------------------------------------
set local role app_api;
select set_config('app.user_id', '', true);
select set_config('app.shop_id', '', true);
do $$
begin
  if (select count(*) from public.shops) <> 0 then raise exception 'no context must see 0 shops'; end if;
  if (select count(*) from public.memberships) <> 0 then raise exception 'no context must see 0 memberships'; end if;
  if (select count(*) from public.profiles) <> 0 then raise exception 'no context must see 0 profiles'; end if;
end $$;
reset role;

-- Client role (authenticated) -----------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
do $$
begin
  if (select count(*) from public.shops) <> 1 then raise exception 'client A should see exactly 1 shop'; end if;
  if (select count(*) from public.shops where id = current_setting('test.shop_b')::uuid) <> 0 then raise exception 'client A can see shop B'; end if;
end $$;
select pg_temp.expect_error($q$update public.shops set name = 'Hacked'$q$, '42501');
select pg_temp.expect_error($q$delete from public.memberships$q$, '42501');
reset role;

set local role anon;
select pg_temp.expect_error($q$select * from public.shops$q$, '42501');
reset role;

-- Integrity triggers ------------------------------------------------------------------------------
-- the last owner cannot be removed, demoted or deleted
select pg_temp.expect_error(format($q$delete from public.memberships where shop_id = %L$q$, current_setting('test.shop_a')), 'CD003');
select pg_temp.expect_error(format($q$update public.memberships set status = 'removed' where shop_id = %L$q$, current_setting('test.shop_a')), 'CD003');
select pg_temp.expect_error(format($q$update public.memberships set role_id = (select id from public.roles where key = 'staff' and shop_id is null) where shop_id = %L$q$, current_setting('test.shop_a')), 'CD003');

-- a role of shop A cannot be used in shop B
insert into public.roles (shop_id, key, name) values (current_setting('test.shop_a')::uuid, 'custom_a', 'Custom A');
select pg_temp.expect_error(format($q$update public.memberships set role_id = (select id from public.roles where key = 'custom_a') where shop_id = %L$q$, current_setting('test.shop_b')), '23514');

-- deleting a whole shop still works (cascade passes the last-owner rule)
delete from public.shops where id = current_setting('test.shop_b')::uuid;

-- a disabled profile cannot create a shop
update public.profiles set status = 'disabled' where user_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select pg_temp.expect_error($q$select private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','Again','again-test01','PK','ur','PKR','Asia/Karachi')$q$, 'CD001');
reset role;

-- shop limit: user A already owns 1 shop, may own 5, not 6
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop ' || i, 'limit-test-' || i, 'PK', 'ur', 'PKR', 'Asia/Karachi') from generate_series(2, 5) i;
select pg_temp.expect_error($q$select private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Shop 6','limit-test-6','PK','ur','PKR','Asia/Karachi')$q$, 'CD002');
reset role;

do $$ begin raise notice 'ALL ISOLATION CHECKS PASSED'; end $$;
rollback;
