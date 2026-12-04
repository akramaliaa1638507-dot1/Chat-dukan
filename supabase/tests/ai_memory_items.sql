-- Phase 33B-3c: checks for migration 20261201130000_ai_memory_items.sql (ai_memory_items).
-- Run by hand against a LOCAL Supabase database after all migrations (or by run-all.sh):
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/ai_memory_items.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run
-- (SQLSTATE codes: 42501 permission or row security, 23514 check, 23505 unique, CD030 not written by a person as themselves,
--  CD033 not an active member with ai.manage, CD036 the shop already has 100 items).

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

-- Two users, two shops -------------------------------------------------------------------------------------------
insert into auth.users (id, aud, role, email)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b@example.test');
insert into public.profiles (user_id) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test33c', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test33c', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- 1. Catalog: rights -----------------------------------------------------------------------------------------------------
do $$
begin
  if has_table_privilege('app_worker', 'public.ai_memory_items', 'INSERT') or has_table_privilege('app_worker', 'public.ai_memory_items', 'UPDATE')
     or has_table_privilege('app_worker', 'public.ai_memory_items', 'DELETE') then
    raise exception 'the worker only reads memory';
  end if;
  if not has_table_privilege('app_worker', 'public.ai_memory_items', 'SELECT') then raise exception 'the worker reads memory'; end if;
  if has_column_privilege('app_api', 'public.ai_memory_items', 'shop_id', 'UPDATE') or has_column_privilege('app_api', 'public.ai_memory_items', 'created_by', 'UPDATE')
     or has_column_privilege('app_api', 'public.ai_memory_items', 'source', 'UPDATE') or has_column_privilege('app_api', 'public.ai_memory_items', 'created_at', 'UPDATE') then
    raise exception 'the identity of an item never changes';
  end if;
  if not has_column_privilege('app_api', 'public.ai_memory_items', 'content', 'UPDATE') or not has_column_privilege('app_api', 'public.ai_memory_items', 'kind', 'UPDATE')
     or not has_column_privilege('app_api', 'public.ai_memory_items', 'expires_at', 'UPDATE') then
    raise exception 'kind, content and expires_at can be changed';
  end if;
  if has_table_privilege('anon', 'public.ai_memory_items', 'SELECT') or has_table_privilege('authenticated', 'public.ai_memory_items', 'SELECT')
     or has_table_privilege('app_platform_ai', 'public.ai_memory_items', 'SELECT') then
    raise exception 'no client or platform AI access';
  end if;
  if not ('ai.manage' = any (private.member_permissions(current_setting('test.shop_a')::uuid, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'))) then
    raise exception 'the owner role carries ai.manage';
  end if;
end $$;

-- 2. The owner of shop A writes memory ----------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.actor_type', 'user', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);

insert into public.ai_memory_items (shop_id, kind, content, created_by)
values (current_setting('test.shop_a')::uuid, 'business_fact', 'We close on Fridays at 5 pm.', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
do $$
declare v record;
begin
  select * into v from public.ai_memory_items where shop_id = current_setting('test.shop_a')::uuid;
  if v.source <> 'human' or v.scope_type <> 'shop' then raise exception 'source and scope default to human and shop'; end if;
  if v.expires_at < now() + interval '11 months' or v.expires_at > now() + interval '13 months' then raise exception 'the default expiry is 12 months'; end if;
end $$;

-- the same text twice, an email, a long number (with separators), a key, a text that is too short or too long, a wrong kind, a forged author, a forged shop
select pg_temp.expect_error($$insert into public.ai_memory_items (shop_id, kind, content, created_by) values (current_setting('test.shop_a')::uuid, 'business_fact', 'We close on Fridays at 5 pm.', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$$, '23505');
select pg_temp.expect_error($$insert into public.ai_memory_items (shop_id, kind, content, created_by) values (current_setting('test.shop_a')::uuid, 'business_fact', 'Write to ali@example.com for wholesale', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$$, '23514');
select pg_temp.expect_error($$insert into public.ai_memory_items (shop_id, kind, content, created_by) values (current_setting('test.shop_a')::uuid, 'business_fact', 'Call 0300-123 45 678 for the supplier', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$$, '23514');
select pg_temp.expect_error($$insert into public.ai_memory_items (shop_id, kind, content, created_by) values (current_setting('test.shop_a')::uuid, 'business_fact', 'The key is abcdefghijklmnopqrstuvwxyz0123456789', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$$, '23514');
select pg_temp.expect_error($$insert into public.ai_memory_items (shop_id, kind, content, created_by) values (current_setting('test.shop_a')::uuid, 'business_fact', 'ab', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$$, '23514');
select pg_temp.expect_error($$insert into public.ai_memory_items (shop_id, kind, content, created_by) values (current_setting('test.shop_a')::uuid, 'business_fact', repeat('a ', 251), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$$, '23514');
select pg_temp.expect_error($$insert into public.ai_memory_items (shop_id, kind, content, created_by) values (current_setting('test.shop_a')::uuid, 'secret_stuff', 'Some note here', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$$, '23514');
select pg_temp.expect_error($$insert into public.ai_memory_items (shop_id, kind, content, source, created_by) values (current_setting('test.shop_a')::uuid, 'business_fact', 'From a proposal', 'proposal', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$$, '23514');
select pg_temp.expect_error($$insert into public.ai_memory_items (shop_id, kind, content, created_by) values (current_setting('test.shop_a')::uuid, 'business_fact', 'Written for someone else', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')$$, 'CD030');
select pg_temp.expect_error($$insert into public.ai_memory_items (shop_id, kind, content, created_by) values (current_setting('test.shop_b')::uuid, 'business_fact', 'Wrong shop for this context', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$$, '42501');

-- change: kind, content and expiry; nothing else
update public.ai_memory_items set content = 'We close on Fridays at 6 pm.', kind = 'operating_note', expires_at = now() + interval '18 months' where shop_id = current_setting('test.shop_a')::uuid;
select pg_temp.expect_error($$update public.ai_memory_items set shop_id = current_setting('test.shop_b')::uuid$$, '42501');
select pg_temp.expect_error($$update public.ai_memory_items set created_by = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'$$, '42501');
select pg_temp.expect_error($$update public.ai_memory_items set content = 'Mail me at x@example.org please'$$, '23514');

-- 3. The limit: 100 items that have not expired --------------------------------------------
do $$
begin
  for i in 1..99 loop
    insert into public.ai_memory_items (shop_id, kind, content, created_by)
    values (current_setting('test.shop_a')::uuid, 'business_fact', 'Fact number ' || i, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  end loop;
end $$;
select pg_temp.expect_error($$insert into public.ai_memory_items (shop_id, kind, content, created_by) values (current_setting('test.shop_a')::uuid, 'business_fact', 'One too many', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$$, 'CD036');
-- room again after a delete
delete from public.ai_memory_items where content = 'Fact number 1';
insert into public.ai_memory_items (shop_id, kind, content, created_by)
values (current_setting('test.shop_a')::uuid, 'business_fact', 'Room again after a delete', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

-- 4. The worker reads, writes nothing -----------------------------------------------------------------------------------
reset role;
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.actor_type', 'system', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
do $$ begin if (select count(*) from public.ai_memory_items) <> 100 then raise exception 'the worker reads the memory of the shop'; end if; end $$;
select pg_temp.expect_error($$insert into public.ai_memory_items (shop_id, kind, content, created_by) values (current_setting('test.shop_a')::uuid, 'business_fact', 'Worker write', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$$, '42501');
select pg_temp.expect_error($$update public.ai_memory_items set content = 'Worker change'$$, '42501');
select pg_temp.expect_error($$delete from public.ai_memory_items$$, '42501');

-- 5. Isolation: the owner of shop B sees nothing of shop A, cannot write, change or delete -------------------------------
reset role;
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.actor_type', 'user', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$ begin if (select count(*) from public.ai_memory_items) <> 0 then raise exception 'shop B sees the memory of shop A'; end if; end $$;
-- B with the context of shop A: not a member there, so nothing is written, changed or deleted
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select pg_temp.expect_error($$insert into public.ai_memory_items (shop_id, kind, content, created_by) values (current_setting('test.shop_a')::uuid, 'business_fact', 'Intruder', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')$$, 'CD033');
do $$
declare n int;
begin
  update public.ai_memory_items set content = 'Intruder edit';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'a non member changed an item'; end if;
  delete from public.ai_memory_items;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'a non member deleted an item'; end if;
end $$;

-- 6. The owner of shop A deletes one item; hard delete ------------------------------------------------------------------
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
delete from public.ai_memory_items where content = 'Room again after a delete';
do $$ begin if exists (select 1 from public.ai_memory_items where content = 'Room again after a delete') then raise exception 'delete is a hard delete'; end if; end $$;

rollback;
