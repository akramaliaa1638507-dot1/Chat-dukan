-- Phase 11: checks for shop_settings, shop_languages and private.update_shop_basics.
-- Run by hand against a LOCAL Supabase database, after the nine migrations:
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/settings.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run
-- (SQLSTATE: 42501 permission or row security, 23514 check, 23505 unique, 23503 foreign key, CD020 not a person,
-- CD040 shop not changeable, CD041 currency locked).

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
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test11', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test11', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- 1. shop_settings ------------------------------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
insert into public.shop_settings (shop_id, order_mode, auto_order_limit_minor, updated_by)
values (current_setting('test.shop_a')::uuid, 'automatic', 500000, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
do $$ begin
  if (select delivery_methods from public.shop_settings) <> array['own_riders', 'couriers'] or (select ai_provider_key from public.shop_settings) <> 'openai' then raise exception 'defaults'; end if;
end $$;
update public.shop_settings set order_mode = 'approval', auto_order_limit_minor = null, ai_provider_key = 'google', delivery_methods = array['couriers'], notification_prefs = '{"channels": ["web"]}';
-- the limit goes with the mode
select pg_temp.expect_error($q$update public.shop_settings set order_mode = 'automatic'$q$, '23514');
select pg_temp.expect_error($q$update public.shop_settings set auto_order_limit_minor = 100$q$, '23514');
select pg_temp.expect_error($q$update public.shop_settings set order_mode = 'automatic', auto_order_limit_minor = 0$q$, '23514');
select pg_temp.expect_error($q$update public.shop_settings set order_mode = 'automatic', auto_order_limit_minor = 2000000000$q$, '23514');
select pg_temp.expect_error($q$update public.shop_settings set order_mode = 'manual'$q$, '23514');
select pg_temp.expect_error($q$update public.shop_settings set delivery_methods = array[]::text[]$q$, '23514');
select pg_temp.expect_error($q$update public.shop_settings set delivery_methods = array['drone']$q$, '23514');
select pg_temp.expect_error($q$update public.shop_settings set ai_provider_key = 'skynet'$q$, '23514');
select pg_temp.expect_error($q$update public.shop_settings set notification_prefs = '[]'::jsonb$q$, '23514');
select pg_temp.expect_error($q$update public.shop_settings set shop_id = current_setting('test.shop_b')::uuid$q$, '42501');
select pg_temp.expect_error($q$insert into public.shop_settings (shop_id, order_mode) values (current_setting('test.shop_b')::uuid, 'approval')$q$, '42501');
select pg_temp.expect_error($q$delete from public.shop_settings$q$, '42501');
-- only a person changes settings
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$update public.shop_settings set ai_provider_key = 'openai'$q$, 'CD020');
select set_config('app.actor_type', 'system', true);
select pg_temp.expect_error($q$update public.shop_settings set ai_provider_key = 'openai'$q$, 'CD020');
reset role;

-- the job role reads, never writes
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
do $$ begin if (select count(*) from public.shop_settings) <> 1 then raise exception 'worker should read the settings of its shop'; end if; end $$;
select pg_temp.expect_error($q$update public.shop_settings set ai_provider_key = 'openai'$q$, '42501');
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$ begin if exists (select 1 from public.shop_settings) then raise exception 'worker sees settings of another shop'; end if; end $$;
reset role;

-- 2. shop_languages -----------------------------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
insert into public.shop_languages (shop_id, language_code, role) values (current_setting('test.shop_a')::uuid, 'ur', 'dashboard'), (current_setting('test.shop_a')::uuid, 'ur', 'customer'), (current_setting('test.shop_a')::uuid, 'en', 'customer');
select pg_temp.expect_error($q$insert into public.shop_languages (shop_id, language_code, role) values (current_setting('test.shop_a')::uuid, 'en', 'dashboard')$q$, '23505'); -- one dashboard language
select pg_temp.expect_error($q$insert into public.shop_languages (shop_id, language_code, role) values (current_setting('test.shop_a')::uuid, 'xx', 'customer')$q$, '23503');
select pg_temp.expect_error($q$insert into public.shop_languages (shop_id, language_code, role) values (current_setting('test.shop_a')::uuid, 'fr', 'staff')$q$, '23514');
select pg_temp.expect_error($q$insert into public.shop_languages (shop_id, language_code, role) values (current_setting('test.shop_b')::uuid, 'ur', 'customer')$q$, '42501');
select pg_temp.expect_error($q$update public.shop_languages set language_code = 'en'$q$, '42501'); -- replace the set, never edit a row
-- replacing the set works (delete then insert)
delete from public.shop_languages;
insert into public.shop_languages (shop_id, language_code, role) values (current_setting('test.shop_a')::uuid, 'en', 'dashboard'), (current_setting('test.shop_a')::uuid, 'en', 'customer');
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$delete from public.shop_languages$q$, 'CD020');
reset role;
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$ begin if exists (select 1 from public.shop_languages) or exists (select 1 from public.shop_settings) then raise exception 'shop B sees settings of shop A'; end if; end $$;
reset role;

-- 3. update_shop_basics ---------------------------------------------------------------------------------------------------------
-- the shop is still in onboarding: name, language, time zone and currency can change
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
select private.update_shop_basics(current_setting('test.shop_a')::uuid, '  Ali General Store ', 'en', null, 'USD');
reset role;
do $$ begin
  if (select name from public.shops where id = current_setting('test.shop_a')::uuid) <> 'Ali General Store' then raise exception 'name must be trimmed and changed'; end if;
  if (select default_language from public.shops where id = current_setting('test.shop_a')::uuid) <> 'en' or (select default_currency from public.shops where id = current_setting('test.shop_a')::uuid) <> 'USD' then raise exception 'language and currency'; end if;
  if (select timezone from public.shops where id = current_setting('test.shop_a')::uuid) <> 'Asia/Karachi' then raise exception 'null must keep the time zone'; end if;
  if (select business_country from public.shops where id = current_setting('test.shop_a')::uuid) <> 'PK' then raise exception 'country must never change'; end if;
end $$;
-- another shop than the transaction's, a member without settings.write, and no UPDATE on shops
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select pg_temp.expect_error($q$select private.update_shop_basics(current_setting('test.shop_b')::uuid, 'Hacked', null, null, null)$q$, '42501');
select pg_temp.expect_error($q$update public.shops set name = 'Hacked' where id = current_setting('test.shop_a')::uuid$q$, '42501');
select pg_temp.expect_error($q$select private.update_shop_basics(current_setting('test.shop_a')::uuid, 'x', null, null, null)$q$, '23514'); -- name too short (shops check)
select pg_temp.expect_error($q$select private.update_shop_basics(current_setting('test.shop_a')::uuid, null, 'xx', null, null)$q$, '23503');
reset role;
insert into public.memberships (shop_id, user_id, role_id, status)
select current_setting('test.shop_a')::uuid, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', r.id, 'active' from public.roles r where r.key = 'staff' and r.shop_id is null;
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select pg_temp.expect_error($q$select private.update_shop_basics(current_setting('test.shop_a')::uuid, 'Staff change', null, null, null)$q$, '42501');
reset role;
-- once the shop is active the currency is locked, other changes still work
update public.shops set status = 'active' where id = current_setting('test.shop_a')::uuid;
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select pg_temp.expect_error($q$select private.update_shop_basics(current_setting('test.shop_a')::uuid, null, null, null, 'PKR')$q$, 'CD041');
select private.update_shop_basics(current_setting('test.shop_a')::uuid, 'Ali Store', null, null, null);
reset role;
-- a suspended shop cannot be changed at all
update public.shops set status = 'suspended' where id = current_setting('test.shop_a')::uuid;
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select pg_temp.expect_error($q$select private.update_shop_basics(current_setting('test.shop_a')::uuid, 'Nope', null, null, null)$q$, 'CD040');
reset role;
-- other roles cannot call it
set local role app_worker;
select pg_temp.expect_error($q$select private.update_shop_basics(current_setting('test.shop_b')::uuid, 'x', null, null, null)$q$, '42501');
reset role;
set local role app_platform_ai;
select pg_temp.expect_error($q$select private.update_shop_basics(current_setting('test.shop_b')::uuid, 'x', null, null, null)$q$, '42501');
reset role;

do $$ begin raise notice 'settings.sql: all checks passed'; end $$;
rollback;
