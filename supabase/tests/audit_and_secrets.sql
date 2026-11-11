-- Phase 6: checks for audit_logs, integration_accounts, integration_credentials and the rotation function.
-- Run by hand against a LOCAL Supabase database, after the five migrations:
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/audit_and_secrets.sql
-- Runs inside one transaction and rolls back. Written without a database: NOT run yet.
-- Expect small fixes on the first run (error codes in particular: 42501 = permission denied or row
-- security violation, 23514 = check violation, CD010 = our append-only trigger).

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

-- Two users, two shops, one integration account each (as the migration role + app_api) -------------
insert into auth.users (id, aud, role, email)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b@example.test');
insert into public.profiles (user_id) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test06', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test06', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);

select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
insert into public.integration_accounts (id, shop_id, provider_type, provider_key)
values ('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', current_setting('test.shop_a')::uuid, 'channel', 'whatsapp');

select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
insert into public.integration_accounts (id, shop_id, provider_type, provider_key)
values ('b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1', current_setting('test.shop_b')::uuid, 'channel', 'whatsapp');
reset role;

-- 1. integration_accounts: tenant isolation ----------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
do $$
begin
  if (select count(*) from public.integration_accounts) <> 1 then raise exception 'shop A should see exactly its own account'; end if;
  if exists (select 1 from public.integration_accounts where id = 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1') then raise exception 'shop A can see the account of shop B'; end if;
end $$;
select pg_temp.expect_error($q$insert into public.integration_accounts (shop_id, provider_type, provider_key) values (current_setting('test.shop_b')::uuid, 'channel', 'telegram')$q$, '42501');
select pg_temp.expect_error($q$delete from public.integration_accounts$q$, '42501');
reset role;

-- no shop in the transaction: nothing is visible (fail closed)
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', '', true);
do $$ begin if (select count(*) from public.integration_accounts) <> 0 then raise exception 'rows visible without a shop'; end if; end $$;
reset role;

-- clients get nothing
set local role authenticated;
select pg_temp.expect_error($q$select 1 from public.integration_accounts$q$, '42501');
select pg_temp.expect_error($q$select 1 from public.audit_logs$q$, '42501');
select pg_temp.expect_error($q$select 1 from private.integration_credentials$q$, '42501');
reset role;
set local role anon;
select pg_temp.expect_error($q$select 1 from public.audit_logs$q$, '42501');
reset role;

-- 2. audit_logs: what the backend may write ----------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
insert into public.audit_logs (shop_id, actor_type, actor_id, action, entity_type, entity_id, after)
values (current_setting('test.shop_a')::uuid, 'user', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role.change', 'membership', 'm1', '{"role_key":"admin"}');

-- a user row may not name another user
select pg_temp.expect_error($q$insert into public.audit_logs (shop_id, actor_type, actor_id, action, entity_type) values (current_setting('test.shop_a')::uuid, 'user', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'role.change', 'membership')$q$, '42501');
-- not for another shop
select pg_temp.expect_error($q$insert into public.audit_logs (shop_id, actor_type, actor_id, action, entity_type) values (current_setting('test.shop_b')::uuid, 'user', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role.change', 'membership')$q$, '42501');
-- not platform scope, not the admin actor type
select pg_temp.expect_error($q$insert into public.audit_logs (scope_type, shop_id, actor_type, actor_id, action, entity_type) values ('platform', null, 'user', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role.change', 'membership')$q$, '42501');
select pg_temp.expect_error($q$insert into public.audit_logs (shop_id, actor_type, actor_id, action, entity_type) values (current_setting('test.shop_a')::uuid, 'admin', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role.change', 'membership')$q$, '42501');
-- shape rules
select pg_temp.expect_error($q$insert into public.audit_logs (shop_id, actor_type, actor_id, action, entity_type) values (current_setting('test.shop_a')::uuid, 'ai', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'refund.request', 'refund')$q$, '23514');
select pg_temp.expect_error($q$insert into public.audit_logs (shop_id, actor_type, actor_id, action, entity_type) values (current_setting('test.shop_a')::uuid, 'system', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'job.run', 'job')$q$, '23514');
select pg_temp.expect_error($q$insert into public.audit_logs (shop_id, actor_type, actor_id, action, entity_type) values (current_setting('test.shop_a')::uuid, 'user', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'BadName', 'membership')$q$, '23514');
-- AI row with agent and run id is accepted
insert into public.audit_logs (shop_id, actor_type, actor_id, agent_run_id, approved_by, action, entity_type)
values (current_setting('test.shop_a')::uuid, 'ai', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'refund.request', 'refund');

-- no update, no delete, no truncate for the backend role
select pg_temp.expect_error($q$update public.audit_logs set action = 'x.y'$q$, '42501');
select pg_temp.expect_error($q$delete from public.audit_logs$q$, '42501');
select pg_temp.expect_error($q$truncate public.audit_logs$q$, '42501');

-- read: own shop only
do $$ begin
  if (select count(*) from public.audit_logs) <> 2 then raise exception 'shop A should see its 2 audit rows'; end if;
end $$;
reset role;

-- shop B sees none of A's rows
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$ begin if (select count(*) from public.audit_logs) <> 0 then raise exception 'shop B can see audit rows of shop A'; end if; end $$;
reset role;

-- the worker may write a system row but cannot read audit rows
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
insert into public.audit_logs (shop_id, actor_type, action, entity_type)
values (current_setting('test.shop_a')::uuid, 'system', 'job.run', 'job');
select pg_temp.expect_error($q$select 1 from public.audit_logs$q$, '42501');
reset role;

-- even the table owner cannot change history (trigger)
select pg_temp.expect_error($q$update public.audit_logs set action = 'x.y'$q$, 'CD010');
select pg_temp.expect_error($q$delete from public.audit_logs$q$, 'CD010');
select pg_temp.expect_error($q$truncate public.audit_logs$q$, 'CD010');

-- 3. integration_credentials -------------------------------------------------------------------------
-- 12-byte nonces, 48-byte wrapped key, 21-byte ciphertext (5 bytes + 16 tag): sizes only, not real crypto
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
insert into private.integration_credentials (integration_account_id, shop_id, ciphertext, nonce, wrapped_key, wrap_nonce, key_id, key_version)
values ('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', current_setting('test.shop_a')::uuid,
        decode(repeat('11', 21), 'hex'), decode(repeat('22', 12), 'hex'), decode(repeat('33', 48), 'hex'), decode(repeat('44', 12), 'hex'), 'main', 1);

-- wrong sizes are refused
select pg_temp.expect_error($q$update private.integration_credentials set nonce = decode('00', 'hex')$q$, '23514');
-- a revoked row must not keep the secret
select pg_temp.expect_error($q$update private.integration_credentials set revoked_at = now()$q$, '23514');
-- no delete
select pg_temp.expect_error($q$delete from private.integration_credentials$q$, '42501');
-- another shop's account cannot get a credential (policy and composite foreign key)
select pg_temp.expect_error($q$insert into private.integration_credentials (integration_account_id, shop_id, ciphertext, nonce, wrapped_key, wrap_nonce, key_id, key_version) values ('b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1', current_setting('test.shop_b')::uuid, decode(repeat('11', 21), 'hex'), decode(repeat('22', 12), 'hex'), decode(repeat('33', 48), 'hex'), decode(repeat('44', 12), 'hex'), 'main', 1)$q$, '42501');
reset role;

-- shop B cannot see shop A's credential
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$ begin if (select count(*) from private.integration_credentials) <> 0 then raise exception 'shop B can see a credential of shop A'; end if; end $$;
reset role;

-- 4. rotation function: worker only, ids only ---------------------------------------------------------
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.shop_id', '', true);
do $$
declare r record;
begin
  select * into r from private.list_stale_credentials('main', 2, 10);
  if r.integration_account_id is distinct from 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1'::uuid then raise exception 'worker should see account A1 as stale for main:2'; end if;
  if exists (select 1 from private.list_stale_credentials('main', 1, 10)) then raise exception 'main:1 is current, nothing should be stale'; end if;
end $$;
reset role;

set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select pg_temp.expect_error($q$select * from private.list_stale_credentials('main', 2, 10)$q$, '42501');
reset role;

-- revoke through the real path: all four binary fields cleared together is accepted
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
update private.integration_credentials
   set revoked_at = now(), ciphertext = null, nonce = null, wrapped_key = null, wrap_nonce = null
 where integration_account_id = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
reset role;
set local role app_worker;
do $$ begin
  if exists (select 1 from private.list_stale_credentials('main', 2, 10)) then raise exception 'a revoked credential must not be listed for rotation'; end if;
end $$;
reset role;

do $$ begin raise notice 'audit_and_secrets.sql: all checks passed'; end $$;
rollback;
