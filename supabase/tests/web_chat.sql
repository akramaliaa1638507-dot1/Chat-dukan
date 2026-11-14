-- Phase 21: checks for migration 19 (website chat switch and public lookup).
-- Run by hand against a LOCAL Supabase database after the nineteen migrations, or through run-all.sh:
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/web_chat.sql
-- One transaction, rolled back. Written without a database: NOT run.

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
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a21@example.test'),
       ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'authenticated', 'authenticated', 'c21@example.test');
insert into public.profiles (user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test21', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

insert into public.roles (id, shop_id, key, name) values ('cc000000-0000-4000-8000-0000000000e2', current_setting('test.shop_a')::uuid, 'no_perms_21', 'No permissions');
insert into public.memberships (shop_id, user_id, role_id) values (current_setting('test.shop_a')::uuid, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'cc000000-0000-4000-8000-0000000000e2');

-- off by default: the public lookup finds nothing
set local role app_api;
do $$
begin
  if exists (select 1 from private.public_web_chat_shop('shop-a-test21')) then raise exception 'a new shop must have the website chat off'; end if;
end $$;
reset role;

-- a shop still in setup cannot turn it on (CD042), the owner of an active shop can
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error(format('select private.set_web_chat_enabled(%L, true)', current_setting('test.shop_a')), 'CD042');
reset role;
update public.shops set status = 'active' where id = current_setting('test.shop_a')::uuid;

set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
do $$
declare v_before boolean; v_row record; v_count int;
begin
  v_before := private.set_web_chat_enabled(current_setting('test.shop_a')::uuid, true);
  if v_before is distinct from false then raise exception 'the previous value should be false, got %', v_before; end if;
  select count(*) into v_count from private.public_web_chat_shop('shop-a-test21');
  if v_count <> 1 then raise exception 'the public lookup must find the shop once it is on, got %', v_count; end if;
  select * into v_row from private.public_web_chat_shop('shop-a-test21');
  if v_row.name <> 'Shop A' or v_row.language <> 'ur' then raise exception 'unexpected lookup row'; end if;
  -- malformed slugs find nothing and never raise
  if exists (select 1 from private.public_web_chat_shop('A')) or exists (select 1 from private.public_web_chat_shop('Shop-A-Test21')) or exists (select 1 from private.public_web_chat_shop('')) then
    raise exception 'a malformed slug matched';
  end if;
  -- repeating the same value is harmless and reports the new previous value
  v_before := private.set_web_chat_enabled(current_setting('test.shop_a')::uuid, true);
  if v_before is distinct from true then raise exception 'the previous value should be true, got %', v_before; end if;
end $$;
-- off again, and an unknown shop in the context is refused
do $$
begin
  perform private.set_web_chat_enabled(current_setting('test.shop_a')::uuid, false);
  if exists (select 1 from private.public_web_chat_shop('shop-a-test21')) then raise exception 'the lookup must find nothing after it is turned off'; end if;
end $$;
select pg_temp.expect_error($q$select private.set_web_chat_enabled('00000000-0000-4000-8000-000000000000', true)$q$, '42501');

-- a member without integrations.manage is refused
select set_config('app.user_id', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', true);
select pg_temp.expect_error(format('select private.set_web_chat_enabled(%L, true)', current_setting('test.shop_a')), '42501');

-- a non-human actor is refused (CD020)
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.actor_type', 'system', true);
select pg_temp.expect_error(format('select private.set_web_chat_enabled(%L, true)', current_setting('test.shop_a')), 'CD020');
reset role;

-- who may call the functions: the API role only (no client role, no worker)
do $$
begin
  if has_function_privilege('anon', 'private.public_web_chat_shop(text)', 'execute')
     or has_function_privilege('authenticated', 'private.public_web_chat_shop(text)', 'execute')
     or has_function_privilege('app_worker', 'private.public_web_chat_shop(text)', 'execute')
     or has_function_privilege('anon', 'private.set_web_chat_enabled(uuid, boolean)', 'execute')
     or has_function_privilege('authenticated', 'private.set_web_chat_enabled(uuid, boolean)', 'execute')
     or has_function_privilege('app_worker', 'private.set_web_chat_enabled(uuid, boolean)', 'execute') then
    raise exception 'a role other than app_api can call a website chat function';
  end if;
  if not has_function_privilege('app_api', 'private.public_web_chat_shop(text)', 'execute') then raise exception 'app_api must be able to look the shop up'; end if;
end $$;

rollback;
select 'web chat ok';
