-- Phase 33B-2: checks for migration 20261201120000_ai_shop_context.sql (private.ai_shop_profile).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/ai_shop_context.sql
-- One transaction, rolled back. Written without a database: NOT run yet.

begin;

insert into auth.users (id, aud, role, email) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a@example.test');
insert into public.profiles (user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test34', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;
insert into auth.users (id, aud, role, email) values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b@example.test');
insert into public.profiles (user_id) values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test34', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

do $$
begin
  -- rights: the worker may run it, nobody else (not the API, not anon, not authenticated)
  if not has_function_privilege('app_worker', 'private.ai_shop_profile()', 'EXECUTE') then raise exception 'app_worker must run ai_shop_profile'; end if;
  if has_function_privilege('app_api', 'private.ai_shop_profile()', 'EXECUTE') then raise exception 'app_api must not run ai_shop_profile'; end if;
  if has_function_privilege('anon', 'private.ai_shop_profile()', 'EXECUTE') or has_function_privilege('authenticated', 'private.ai_shop_profile()', 'EXECUTE') then raise exception 'anon and authenticated must not run ai_shop_profile'; end if;
end $$;

-- as the worker in shop A: exactly shop A, and only the plain profile columns
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'system', true);
do $$
declare v_n int; v_name text;
begin
  select count(*), min(name) into v_n, v_name from private.ai_shop_profile();
  if v_n <> 1 or v_name <> 'Shop A' then raise exception 'worker in shop A must see exactly Shop A, got % rows (%)', v_n, v_name; end if;
end $$;

-- as the worker in shop B: shop B, never shop A
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$
declare v_name text;
begin
  select min(name) into v_name from private.ai_shop_profile();
  if v_name <> 'Shop B' then raise exception 'worker in shop B must see Shop B, got %', v_name; end if;
end $$;

-- with no shop in the transaction: no row
select set_config('app.shop_id', '', true);
do $$
begin
  if exists (select 1 from private.ai_shop_profile()) then raise exception 'no shop in the transaction must give no row'; end if;
end $$;
reset role;

rollback;
