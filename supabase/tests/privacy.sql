-- Phase 9: checks for shop_privacy_settings, consent_records, data_requests and private.list_shop_ids.
-- Run by hand against a LOCAL Supabase database, after the seven migrations:
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/privacy.sql
-- One transaction, rolled back. Written without a database: NOT run yet. Expect small fixes on the first run
-- (SQLSTATE: 42501 permission or row security, 23514 check, 23505 unique, CD020 not allowed actor, CD030 consent
-- is append-only, CD031 bad data request change).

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
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test09', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test09', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- 1. shop_privacy_settings -------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
insert into public.shop_privacy_settings (shop_id, updated_by) values (current_setting('test.shop_a')::uuid, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
do $$ begin
  if (select retention_chat_days from public.shop_privacy_settings) <> 365 or (select retention_media_days from public.shop_privacy_settings) <> 90 or (select ai_memory_days from public.shop_privacy_settings) <> 365 then
    raise exception 'defaults must be 365, 90, 365';
  end if;
end $$;
update public.shop_privacy_settings set retention_chat_days = 90, retention_media_days = 30, ai_memory_days = 180;
select pg_temp.expect_error($q$update public.shop_privacy_settings set retention_chat_days = 30$q$, '23514');
select pg_temp.expect_error($q$update public.shop_privacy_settings set retention_media_days = 45$q$, '23514');
select pg_temp.expect_error($q$update public.shop_privacy_settings set ai_memory_days = 1000$q$, '23514');
select pg_temp.expect_error($q$update public.shop_privacy_settings set shop_id = current_setting('test.shop_b')::uuid$q$, '42501');
select pg_temp.expect_error($q$insert into public.shop_privacy_settings (shop_id) values (current_setting('test.shop_b')::uuid)$q$, '42501');
select pg_temp.expect_error($q$delete from public.shop_privacy_settings$q$, '42501');
-- not a human: refused
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$update public.shop_privacy_settings set retention_chat_days = 730$q$, 'CD020');
select set_config('app.actor_type', 'system', true);
select pg_temp.expect_error($q$update public.shop_privacy_settings set retention_chat_days = 730$q$, 'CD020');
reset role;

-- the job role reads settings of its shop only and cannot change them
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'system', true);
do $$ begin if (select count(*) from public.shop_privacy_settings) <> 1 then raise exception 'worker should read the settings of its shop'; end if; end $$;
select pg_temp.expect_error($q$update public.shop_privacy_settings set retention_chat_days = 730$q$, '42501');
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$ begin if (select count(*) from public.shop_privacy_settings) <> 0 then raise exception 'worker sees settings of another shop'; end if; end $$;
reset role;

-- 2. consent_records ---------------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
-- Since migration 17 a consent record and a data request must point at a real customer of the shop.
insert into public.customers (id, shop_id, display_name) values ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', current_setting('test.shop_a')::uuid, 'Consent customer');
insert into public.consent_records (shop_id, subject_type, customer_id, purpose, granted, channel, text_version, source, recorded_by)
values (current_setting('test.shop_a')::uuid, 'customer', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'marketing', true, 'whatsapp', 'privacy-2026-11', 'merchant_recorded', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
insert into public.consent_records (shop_id, subject_type, user_id, purpose, granted, text_version, source, recorded_by)
values (current_setting('test.shop_a')::uuid, 'member', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'terms', true, 'terms-2026-11', 'merchant_recorded', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
-- someone else's name as recorder, another shop, consent in another member's name
select pg_temp.expect_error($q$insert into public.consent_records (shop_id, subject_type, customer_id, purpose, granted, text_version, source, recorded_by) values (current_setting('test.shop_a')::uuid, 'customer', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'marketing', false, 'v1', 'merchant_recorded', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')$q$, '42501');
select pg_temp.expect_error($q$insert into public.consent_records (shop_id, subject_type, customer_id, purpose, granted, text_version, source, recorded_by) values (current_setting('test.shop_b')::uuid, 'customer', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'marketing', false, 'v1', 'merchant_recorded', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$, '42501');
select pg_temp.expect_error($q$insert into public.consent_records (shop_id, subject_type, user_id, purpose, granted, text_version, source, recorded_by) values (current_setting('test.shop_a')::uuid, 'member', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'terms', true, 'v1', 'merchant_recorded', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$, '42501');
-- shape: customer subject needs a customer id; bad purpose
select pg_temp.expect_error($q$insert into public.consent_records (shop_id, subject_type, purpose, granted, text_version, source, recorded_by) values (current_setting('test.shop_a')::uuid, 'customer', 'marketing', true, 'v1', 'merchant_recorded', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$, '23514');
select pg_temp.expect_error($q$insert into public.consent_records (shop_id, subject_type, customer_id, purpose, granted, text_version, source, recorded_by) values (current_setting('test.shop_a')::uuid, 'customer', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'spam', true, 'v1', 'merchant_recorded', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$, '23514');
-- append only
select pg_temp.expect_error($q$update public.consent_records set granted = false$q$, '42501');
select pg_temp.expect_error($q$delete from public.consent_records$q$, '42501');
select pg_temp.expect_error($q$truncate public.consent_records$q$, '42501');
do $$ begin if (select count(*) from public.consent_records) <> 2 then raise exception 'shop A should see its 2 consent rows'; end if; end $$;
reset role;
-- even the owner role cannot rewrite history
select pg_temp.expect_error($q$update public.consent_records set granted = false$q$, 'CD030');
select pg_temp.expect_error($q$truncate public.consent_records$q$, 'CD030');

-- the job role may add a customer's own opt-in, and cannot read the table
-- (a merchant-recorded row from the job role is stopped by the row policy first: 42501, before the check constraint 23514)
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
insert into public.consent_records (shop_id, subject_type, customer_id, purpose, granted, channel, text_version, source)
values (current_setting('test.shop_a')::uuid, 'customer', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'messaging_opt_in', true, 'whatsapp', 'optin-2026-11', 'customer_action');
select pg_temp.expect_error($q$insert into public.consent_records (shop_id, subject_type, customer_id, purpose, granted, text_version, source) values (current_setting('test.shop_a')::uuid, 'customer', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'marketing', true, 'v1', 'merchant_recorded')$q$, '42501');
select pg_temp.expect_error($q$select 1 from public.consent_records$q$, '42501');
reset role;

-- shop B sees none of it
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$ begin if exists (select 1 from public.consent_records) or exists (select 1 from public.shop_privacy_settings) then raise exception 'shop B sees privacy rows of shop A'; end if; end $$;
reset role;

-- 3. data_requests -------------------------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
insert into public.data_requests (shop_id, type, customer_id, requested_by)
values (current_setting('test.shop_a')::uuid, 'export', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
-- one open request per customer and kind
select pg_temp.expect_error($q$insert into public.data_requests (shop_id, type, customer_id, requested_by) values (current_setting('test.shop_a')::uuid, 'export', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$, '23505');
insert into public.data_requests (shop_id, type, customer_id, requested_by)
values (current_setting('test.shop_a')::uuid, 'delete_customer', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
-- another shop, a bad type, starting in a later status
select pg_temp.expect_error($q$insert into public.data_requests (shop_id, type, customer_id, requested_by) values (current_setting('test.shop_b')::uuid, 'export', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$, '42501');
select pg_temp.expect_error($q$insert into public.data_requests (shop_id, type, customer_id, requested_by) values (current_setting('test.shop_a')::uuid, 'sell', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$, '23514');
select pg_temp.expect_error($q$insert into public.data_requests (shop_id, type, customer_id, requested_by, status) values (current_setting('test.shop_a')::uuid, 'export', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'completed')$q$, 'CD031');
-- status order
select pg_temp.expect_error($q$update public.data_requests set status = 'completed' where type = 'export'$q$, 'CD031');
update public.data_requests set status = 'processing' where type = 'export';
do $$ begin if (select started_at from public.data_requests where type = 'export') is null then raise exception 'started_at must be set on processing'; end if; end $$;
update public.data_requests set status = 'completed', result = '{"consent": {"bytes": 2}}' where type = 'export';
do $$ begin if (select completed_at from public.data_requests where type = 'export') is null then raise exception 'completed_at must be set'; end if; end $$;
-- a finished request never changes again
select pg_temp.expect_error($q$update public.data_requests set status = 'failed' where type = 'export'$q$, 'CD031');
select pg_temp.expect_error($q$update public.data_requests set customer_id = gen_random_uuid() where type = 'delete_customer'$q$, '42501');
select pg_temp.expect_error($q$delete from public.data_requests$q$, '42501');
-- result is counts only: size capped, must be an object
-- (the status moves to completed in the same statement: the guard trigger refuses a processing to processing update with CD031 before the check runs)
update public.data_requests set status = 'processing' where type = 'delete_customer';
select pg_temp.expect_error($q$update public.data_requests set status = 'completed', result = '[]'::jsonb where type = 'delete_customer'$q$, '23514');
select pg_temp.expect_error($q$update public.data_requests set status = 'completed', result = jsonb_build_object('x', repeat('a', 9000)) where type = 'delete_customer'$q$, '23514');
-- an AI actor, or an unknown actor, can never request or run an export or deletion
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$update public.data_requests set status = 'failed' where type = 'delete_customer'$q$, 'CD020');
select pg_temp.expect_error($q$insert into public.data_requests (shop_id, type, customer_id, requested_by) values (current_setting('test.shop_a')::uuid, 'export', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$, 'CD020');
select set_config('app.actor_type', '', true);
select pg_temp.expect_error($q$update public.data_requests set status = 'failed' where type = 'delete_customer'$q$, 'CD020');
reset role;

-- shop B sees none of A's requests
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$ begin if exists (select 1 from public.data_requests) then raise exception 'shop B sees requests of shop A'; end if; end $$;
reset role;

-- 4. private.list_shop_ids: worker only, ids only, in pages ------------------------------------------------------------------
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.shop_id', '', true);
do $$
declare n int; first_id uuid; second_id uuid;
begin
  select count(*) into n from private.list_shop_ids(null, 500);
  if n < 2 then raise exception 'worker should list at least the two test shops'; end if;
  select shop_id into first_id from private.list_shop_ids(null, 1);
  select shop_id into second_id from private.list_shop_ids(first_id, 1);
  if second_id is null or second_id <= first_id then raise exception 'paging by id must move forward'; end if;
end $$;
reset role;
set local role app_api;
select pg_temp.expect_error($q$select * from private.list_shop_ids(null, 10)$q$, '42501');
reset role;
set local role app_platform_ai;
select pg_temp.expect_error($q$select * from private.list_shop_ids(null, 10)$q$, '42501');
reset role;

do $$ begin raise notice 'privacy.sql: all checks passed'; end $$;
rollback;
