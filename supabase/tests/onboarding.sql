-- Phase 10: checks for shop_onboarding, private.complete_onboarding and private.request_keys.
-- Run by hand against a LOCAL Supabase database, after the eight migrations:
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/onboarding.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run
-- (SQLSTATE: 42501 permission or row security, 23514 check, 23505 unique, CD020 not a person, CD040 onboarding
-- completed or shop not in onboarding).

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
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test10', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test10', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- a new shop starts in onboarding
do $$ begin
  if (select status from public.shops where id = current_setting('test.shop_a')::uuid) <> 'onboarding' then raise exception 'a new shop must start in onboarding'; end if;
end $$;

-- 1. shop_onboarding ------------------------------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
insert into public.shop_onboarding (shop_id, answers) values (current_setting('test.shop_a')::uuid, '{"ai": {"provider": "openai"}}');
update public.shop_onboarding set answers = answers || '{"currency": {"currency": "PKR"}}'::jsonb;
select pg_temp.expect_error($q$insert into public.shop_onboarding (shop_id) values (current_setting('test.shop_b')::uuid)$q$, '42501');
select pg_temp.expect_error($q$update public.shop_onboarding set answers = '[]'::jsonb$q$, '23514');
select pg_temp.expect_error($q$update public.shop_onboarding set answers = jsonb_build_object('x', repeat('a', 20000))$q$, '23514');
select pg_temp.expect_error($q$update public.shop_onboarding set completed_at = now()$q$, '23514'); -- completed_at and completed_by come together
select pg_temp.expect_error($q$update public.shop_onboarding set shop_id = current_setting('test.shop_b')::uuid$q$, '42501');
select pg_temp.expect_error($q$delete from public.shop_onboarding$q$, '42501');
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$update public.shop_onboarding set answers = '{}'::jsonb$q$, 'CD020');
select set_config('app.actor_type', 'system', true);
select pg_temp.expect_error($q$update public.shop_onboarding set answers = '{}'::jsonb$q$, 'CD020');
reset role;

-- the job role has nothing to do with the wizard
set local role app_worker;
select pg_temp.expect_error($q$select 1 from public.shop_onboarding$q$, '42501');
reset role;

-- shop B sees nothing of A
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$ begin if exists (select 1 from public.shop_onboarding) then raise exception 'shop B sees the onboarding of shop A'; end if; end $$;
reset role;

-- 2. complete_onboarding ------------------------------------------------------------------------------------------------------
-- a member without settings.write (add a plain staff member to shop A) cannot finish it
insert into public.memberships (shop_id, user_id, role_id, status)
select current_setting('test.shop_a')::uuid, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', r.id, 'active' from public.roles r where r.key = 'staff' and r.shop_id is null;
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error($q$select private.complete_onboarding(current_setting('test.shop_a')::uuid, 'ur', 'PKR')$q$, '42501');
reset role;

-- a request for another shop than the one of the transaction is refused, even for the owner
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select pg_temp.expect_error($q$select private.complete_onboarding(current_setting('test.shop_b')::uuid, 'ur', 'PKR')$q$, '42501');
-- app_api has no UPDATE on shops: the function is the only way
select pg_temp.expect_error($q$update public.shops set status = 'active' where id = current_setting('test.shop_a')::uuid$q$, '42501');
-- unknown language or currency is refused by the foreign keys
select pg_temp.expect_error($q$select private.complete_onboarding(current_setting('test.shop_a')::uuid, 'xx', 'PKR')$q$, '23503');
-- the owner finishes: the shop becomes active with the chosen language and currency, the wizard row is frozen
select private.complete_onboarding(current_setting('test.shop_a')::uuid, 'en', 'USD');
update public.shop_onboarding set completed_at = now(), completed_by = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
reset role;
do $$ begin
  if (select status from public.shops where id = current_setting('test.shop_a')::uuid) <> 'active' then raise exception 'shop must be active'; end if;
  if (select default_language from public.shops where id = current_setting('test.shop_a')::uuid) <> 'en' or (select default_currency from public.shops where id = current_setting('test.shop_a')::uuid) <> 'USD' then
    raise exception 'language and currency must be set';
  end if;
end $$;
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error($q$update public.shop_onboarding set answers = '{}'::jsonb$q$, 'CD040');
-- a second completion is refused: the shop is no longer in onboarding
select pg_temp.expect_error($q$select private.complete_onboarding(current_setting('test.shop_a')::uuid, 'ur', 'PKR')$q$, 'CD040');
reset role;
-- app_worker, app_platform_ai and clients cannot call it
set local role app_worker;
select pg_temp.expect_error($q$select private.complete_onboarding(current_setting('test.shop_b')::uuid, 'ur', 'PKR')$q$, '42501');
reset role;
set local role app_platform_ai;
select pg_temp.expect_error($q$select private.complete_onboarding(current_setting('test.shop_b')::uuid, 'ur', 'PKR')$q$, '42501');
reset role;

-- 3. request_keys ----------------------------------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
insert into private.request_keys (user_id, key, shop_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '0b8f7a3e-5c1d-4e2a-9f10-6a7b8c9d0e1f', current_setting('test.shop_a')::uuid);
select pg_temp.expect_error($q$insert into private.request_keys (user_id, key, shop_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '0b8f7a3e-5c1d-4e2a-9f10-6a7b8c9d0e1f', current_setting('test.shop_a')::uuid)$q$, '23505');
select pg_temp.expect_error($q$insert into private.request_keys (user_id, key, shop_id) values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', gen_random_uuid(), current_setting('test.shop_a')::uuid)$q$, '42501');
select pg_temp.expect_error($q$update private.request_keys set shop_id = current_setting('test.shop_b')::uuid$q$, '42501');
select pg_temp.expect_error($q$delete from private.request_keys$q$, '42501');
do $$ begin if (select count(*) from private.request_keys) <> 1 then raise exception 'a person sees only their own keys'; end if; end $$;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
do $$ begin if exists (select 1 from private.request_keys) then raise exception 'another person sees keys of A'; end if; end $$;
reset role;
set local role authenticated;
select pg_temp.expect_error($q$select 1 from private.request_keys$q$, '42501');
reset role;

do $$ begin raise notice 'onboarding.sql: all checks passed'; end $$;
rollback;
