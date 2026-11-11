-- Phase 40A: checks for the logistics foundation (migration 11): provider settings, serviceability, rate cards, shop courier
-- settings, reliability, delivery policy, quotes and selection records.
-- Run by hand against a LOCAL Supabase database, after the eleven migrations:
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/logistics.sql
-- One transaction, rolled back. Written without a database: NOT run (owner testing policy: tests run at the final stabilization stage). Expect small fixes on the first run
-- (SQLSTATE: 42501 permission or row security, 23514 check, 23505 unique, 23503 foreign key, CD020 not a person).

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
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a13@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b13@example.test');
insert into public.profiles (user_id) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test40a', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test40a', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- 1. reference data is there, readable, and not writable through the API -----------------------------------------------------------
do $$ begin
  if (select count(*) from public.courier_provider_settings) < 2 then raise exception 'seed provider settings'; end if;
end $$;
set local role authenticated;
do $$ begin
  if (select count(*) from public.courier_provider_settings) < 2 then raise exception 'authenticated cannot read provider settings'; end if;
end $$;
select pg_temp.expect_error($q$select 1 from public.delivery_quotes$q$, '42501');
select pg_temp.expect_error($q$select 1 from public.shop_delivery_policies$q$, '42501');
reset role;
set local role app_api;
select pg_temp.expect_error($q$insert into public.courier_serviceability (courier_key, country_code) values ('own_riders', 'PK')$q$, '42501');
select pg_temp.expect_error($q$update public.courier_provider_settings set max_retries = 5$q$, '42501');
reset role;

-- data checks as the table owner (migrations and the admin panel write reference data)
insert into public.courier_serviceability (courier_key, country_code, city, cod_supported, max_weight_kg) values ('own_riders', 'PK', 'karachi', true, 20);
select pg_temp.expect_error($q$insert into public.courier_serviceability (courier_key, country_code, city) values ('own_riders', 'PK', 'karachi')$q$, '23505');
select pg_temp.expect_error($q$insert into public.courier_serviceability (courier_key, country_code, city) values ('own_riders', 'pk', 'x')$q$, '23514');
select pg_temp.expect_error($q$insert into public.courier_serviceability (courier_key, country_code, city) values ('own_riders', 'PK', 'Karachi')$q$, '23514');
select pg_temp.expect_error($q$insert into public.courier_serviceability (courier_key, country_code) values ('nobody', 'PK')$q$, '23503');
insert into public.courier_rate_cards (courier_key, country_code, currency, base_fee_minor, eta_min_minutes, eta_max_minutes) values ('own_riders', 'PK', 'PKR', 20000, 60, 180);
select pg_temp.expect_error($q$insert into public.courier_rate_cards (courier_key, country_code, currency, base_fee_minor, eta_min_minutes, eta_max_minutes) values ('own_riders', 'PK', 'PKR', 1, 120, 60)$q$, '23514');
select pg_temp.expect_error($q$insert into public.courier_rate_cards (courier_key, country_code, currency, base_fee_minor, eta_min_minutes, eta_max_minutes, weight_from_kg, weight_to_kg) values ('own_riders', 'PK', 'PKR', 1, 60, 120, 5, 5)$q$, '23514');
select pg_temp.expect_error($q$insert into public.courier_rate_cards (courier_key, country_code, currency, base_fee_minor, eta_min_minutes, eta_max_minutes) values ('own_riders', 'PK', 'rs', 1, 60, 120)$q$, '23514');

-- 2. a courier can be switched on for a shop only when it was released with an adapter ------------------------------------------------
insert into public.couriers (key, name, kind, adapter_key, status) values ('test_provider', 'Test provider', 'api', 'test_provider', 'available');
insert into public.courier_provider_settings (courier_key) values ('test_provider');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error($q$insert into public.shop_courier_settings (shop_id, courier_key, enabled) values (current_setting('test.shop_a')::uuid, 'own_riders', true)$q$, '23514');
insert into public.shop_courier_settings (shop_id, courier_key, enabled, priority) values (current_setting('test.shop_a')::uuid, 'test_provider', true, 10);
insert into public.shop_courier_settings (shop_id, courier_key) values (current_setting('test.shop_a')::uuid, 'own_riders'); -- not enabled: fine
select pg_temp.expect_error($q$update public.shop_courier_settings set enabled = true where courier_key = 'own_riders'$q$, '23514');
-- a connection of another shop cannot be attached (composite foreign key)
select pg_temp.expect_error($q$update public.shop_courier_settings set integration_account_id = gen_random_uuid() where courier_key = 'test_provider'$q$, '23503');
select pg_temp.expect_error($q$update public.shop_courier_settings set shop_id = current_setting('test.shop_b')::uuid where courier_key = 'test_provider'$q$, '42501');
select pg_temp.expect_error($q$delete from public.shop_courier_settings$q$, '42501');
-- only a person changes settings
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$update public.shop_courier_settings set priority = 1 where courier_key = 'test_provider'$q$, 'CD020');
select set_config('app.actor_type', 'user', true);
reset role;
-- the job role may record a connection check, and nothing else
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'system', true);
update public.shop_courier_settings set connection_status = 'error', last_error_code = 'auth_failed', last_checked_at = now() where courier_key = 'test_provider';
select pg_temp.expect_error($q$update public.shop_courier_settings set enabled = false where courier_key = 'test_provider'$q$, '42501');
reset role;

-- 3. delivery policy ---------------------------------------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
insert into public.shop_delivery_policies (shop_id) values (current_setting('test.shop_a')::uuid);
do $$ begin
  if (select auto_dispatch from public.shop_delivery_policies) is not false then raise exception 'auto dispatch must be off by default'; end if;
end $$;
select pg_temp.expect_error($q$update public.shop_delivery_policies set weight_price = 60$q$, '23514');
select pg_temp.expect_error($q$update public.shop_delivery_policies set weight_price = 40, weight_eta = 40, weight_reliability = 20, max_booking_attempts = 9$q$, '23514');
select pg_temp.expect_error($q$update public.shop_delivery_policies set max_delivery_fee_minor = 0$q$, '23514');
select pg_temp.expect_error($q$update public.shop_delivery_policies set preferred_courier_key = 'nobody'$q$, '23503');
update public.shop_delivery_policies set weight_price = 40, weight_eta = 40, weight_reliability = 20, auto_dispatch = true, max_delivery_fee_minor = 50000;
select set_config('app.actor_type', 'ai', true);
select pg_temp.expect_error($q$update public.shop_delivery_policies set auto_dispatch = false$q$, 'CD020');
select set_config('app.actor_type', 'user', true);
reset role;

-- 4. quotes and selection records --------------------------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'system', true);
insert into public.delivery_quotes (id, shop_id, courier_key, fingerprint, request, fee_minor, currency, eta_min_minutes, eta_max_minutes, source, expires_at)
values ('d0000000-0000-4000-8000-000000000001', current_setting('test.shop_a')::uuid, 'test_provider', repeat('a', 64), '{"city": "karachi"}', 30000, 'PKR', 60, 180, 'rate_card', now() + interval '10 minutes');
-- one valid quote per shop, provider and request
select pg_temp.expect_error($q$insert into public.delivery_quotes (shop_id, courier_key, fingerprint, request, fee_minor, currency, eta_min_minutes, eta_max_minutes, source, expires_at)
  values (current_setting('test.shop_a')::uuid, 'test_provider', repeat('a', 64), '{}', 1, 'PKR', 1, 1, 'rate_card', now())$q$, '23505');
update public.delivery_quotes set status = 'superseded' where id = 'd0000000-0000-4000-8000-000000000001';
insert into public.delivery_quotes (id, shop_id, courier_key, fingerprint, request, fee_minor, currency, eta_min_minutes, eta_max_minutes, source, expires_at)
values ('d0000000-0000-4000-8000-000000000002', current_setting('test.shop_a')::uuid, 'test_provider', repeat('a', 64), '{"city": "karachi"}', 28000, 'PKR', 60, 180, 'rate_card', now() + interval '10 minutes');
-- a used quote must name its job, and the fee of a quote cannot be changed after it was made
select pg_temp.expect_error($q$update public.delivery_quotes set status = 'used' where id = 'd0000000-0000-4000-8000-000000000002'$q$, '23514');
select pg_temp.expect_error($q$update public.delivery_quotes set fee_minor = 1 where id = 'd0000000-0000-4000-8000-000000000002'$q$, '42501');
select pg_temp.expect_error($q$insert into public.delivery_quotes (shop_id, courier_key, fingerprint, request, fee_minor, currency, eta_min_minutes, eta_max_minutes, source, expires_at)
  values (current_setting('test.shop_a')::uuid, 'test_provider', 'xyz', '{}', 1, 'PKR', 1, 1, 'rate_card', now())$q$, '23514');
select pg_temp.expect_error($q$delete from public.delivery_quotes$q$, '42501');

insert into public.courier_selections (id, shop_id, fingerprint, candidates, chosen_courier_key, chosen_quote_id, reason, policy_snapshot, created_by_type)
values ('e0000000-0000-4000-8000-000000000001', current_setting('test.shop_a')::uuid, repeat('a', 64), '[{"courierKey": "test_provider"}]', 'test_provider',
        'd0000000-0000-4000-8000-000000000002', 'best_score', '{}', 'system');
-- a choice without a quote is refused, an unknown reason is refused
select pg_temp.expect_error($q$insert into public.courier_selections (shop_id, fingerprint, candidates, chosen_courier_key, reason, policy_snapshot, created_by_type)
  values (current_setting('test.shop_a')::uuid, repeat('a', 64), '[]', 'test_provider', 'best_score', '{}', 'system')$q$, '23514');
select pg_temp.expect_error($q$insert into public.courier_selections (shop_id, fingerprint, candidates, reason, policy_snapshot, created_by_type)
  values (current_setting('test.shop_a')::uuid, repeat('a', 64), '[]', 'because', '{}', 'system')$q$, '23514');
-- a "none serviceable" record needs no quote; the next choice may point at the earlier one
insert into public.courier_selections (shop_id, fingerprint, candidates, reason, policy_snapshot, created_by_type, previous_selection_id)
values (current_setting('test.shop_a')::uuid, repeat('a', 64), '[]', 'none_serviceable', '{}', 'ai', 'e0000000-0000-4000-8000-000000000001');
-- append only
select pg_temp.expect_error($q$update public.courier_selections set reason = 'manual'$q$, '42501');
select pg_temp.expect_error($q$delete from public.courier_selections$q$, '42501');
reset role;

-- 5. isolation between shops -------------------------------------------------------------------------------------------------------------
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
select set_config('app.actor_type', 'user', true);
do $$ begin
  if (select count(*) from public.shop_courier_settings) <> 0 then raise exception 'shop B sees courier settings of shop A'; end if;
  if (select count(*) from public.shop_delivery_policies) <> 0 then raise exception 'shop B sees the policy of shop A'; end if;
  if (select count(*) from public.delivery_quotes) <> 0 then raise exception 'shop B sees quotes of shop A'; end if;
  if (select count(*) from public.courier_selections) <> 0 then raise exception 'shop B sees selections of shop A'; end if;
end $$;
select pg_temp.expect_error($q$insert into public.delivery_quotes (shop_id, courier_key, fingerprint, request, fee_minor, currency, eta_min_minutes, eta_max_minutes, source, expires_at)
  values (current_setting('test.shop_a')::uuid, 'test_provider', repeat('b', 64), '{}', 1, 'PKR', 1, 1, 'rate_card', now())$q$, '42501');
-- shop B cannot point its selection at a quote of shop A (composite foreign key)
select pg_temp.expect_error($q$insert into public.courier_selections (shop_id, fingerprint, candidates, chosen_courier_key, chosen_quote_id, reason, policy_snapshot, created_by_type)
  values (current_setting('test.shop_b')::uuid, repeat('a', 64), '[]', 'test_provider', 'd0000000-0000-4000-8000-000000000002', 'best_score', '{}', 'system')$q$, '23503');
reset role;
set local role app_api;
select set_config('app.shop_id', '', true);
do $$ begin
  if (select count(*) from public.delivery_quotes) <> 0 then raise exception 'no shop context must show nothing'; end if;
end $$;
reset role;

-- 6. the job role computes reliability and may insert quotes (retries), but never edits a choice -------------------------------------------
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'system', true);
insert into public.shop_courier_reliability (shop_id, courier_key, window_days, delivered_count, failed_count, on_time_bp) values (current_setting('test.shop_a')::uuid, 'test_provider', 90, 40, 2, 9100);
select pg_temp.expect_error($q$insert into public.shop_courier_reliability (shop_id, courier_key, window_days) values (current_setting('test.shop_a')::uuid, 'test_provider', 7)$q$, '23514');
select pg_temp.expect_error($q$update public.courier_selections set reason = 'manual'$q$, '42501');
reset role;

rollback;
