-- Phase 22B: checks for migration 20 (one WhatsApp number belongs to one shop at a time).
-- Run by hand against a LOCAL Supabase database after the twenty migrations, or through run-all.sh:
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/whatsapp_connection.sql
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
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a22b@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b22b@example.test');
insert into public.profiles (user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test22b', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test22b', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- the first shop connects the number
insert into public.integration_accounts (shop_id, provider_type, provider_key, status, external_account_id)
values (current_setting('test.shop_a')::uuid, 'channel', 'whatsapp', 'connected', '5550001');

-- the same shop again: the old key refuses it (23505)
select pg_temp.expect_error(format($f$insert into public.integration_accounts (shop_id, provider_type, provider_key, status, external_account_id) values (%L, 'channel', 'whatsapp', 'pending', '5550001')$f$, current_setting('test.shop_a')), '23505');

-- another shop with the same number: the new index refuses it (23505), in every live state
select pg_temp.expect_error(format($f$insert into public.integration_accounts (shop_id, provider_type, provider_key, status, external_account_id) values (%L, 'channel', 'whatsapp', 'pending', '5550001')$f$, current_setting('test.shop_b')), '23505');
select pg_temp.expect_error(format($f$insert into public.integration_accounts (shop_id, provider_type, provider_key, status, external_account_id) values (%L, 'channel', 'whatsapp', 'error', '5550001')$f$, current_setting('test.shop_b')), '23505');

-- a different number is fine
insert into public.integration_accounts (shop_id, provider_type, provider_key, status, external_account_id)
values (current_setting('test.shop_b')::uuid, 'channel', 'whatsapp', 'connected', '5550002');

-- a disabled account frees the number for another shop
update public.integration_accounts set status = 'disabled' where shop_id = current_setting('test.shop_a')::uuid and external_account_id = '5550001';
insert into public.integration_accounts (shop_id, provider_type, provider_key, status, external_account_id)
values (current_setting('test.shop_b')::uuid, 'channel', 'whatsapp', 'connected', '5550001');

-- other providers keep their own rules: the same account id of another provider in two shops is allowed by this index
insert into public.integration_accounts (shop_id, provider_type, provider_key, status, external_account_id)
values (current_setting('test.shop_a')::uuid, 'commerce', 'shopify', 'connected', 'same-store'),
       (current_setting('test.shop_b')::uuid, 'commerce', 'shopify', 'connected', 'same-store');

rollback;
