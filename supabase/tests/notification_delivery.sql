-- Phase 23-3: checks for migration 25 (notification_endpoints, notification_deliveries, private.notification_recipients).
-- Run by hand against a LOCAL Supabase database after the twenty-five migrations, or through run-all.sh:
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/notification_delivery.sql
-- One transaction, rolled back. Written without a database: NOT run. The setup lines are copied from notifications.sql.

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
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a25@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b25@example.test');
insert into public.profiles (user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test25', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test25', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

select set_config('test.member_a', (select id::text from public.memberships where shop_id = current_setting('test.shop_a')::uuid limit 1), true);
select set_config('test.member_b', (select id::text from public.memberships where shop_id = current_setting('test.shop_b')::uuid limit 1), true);
insert into public.notifications (id, shop_id, kind, dedupe_key) values ('90000000-0000-4000-8000-000000000001', current_setting('test.shop_a')::uuid, 'template_status', 'd1');

-- the API of shop A writes and deletes its own member's token
set local role app_api;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
insert into public.notification_endpoints (shop_id, membership_id, channel, token) values (current_setting('test.shop_a')::uuid, current_setting('test.member_a')::uuid, 'push', 'ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]');
select pg_temp.expect_error(format($f$insert into public.notification_endpoints (shop_id, membership_id, channel, token) values (%L, %L, 'push', 'ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]')$f$, current_setting('test.shop_a'), current_setting('test.member_a')), '23505');
select pg_temp.expect_error(format($f$insert into public.notification_endpoints (shop_id, membership_id, channel, token) values (%L, %L, 'sms', 'ExponentPushToken[bbbbbbbbbbbbbbbbbbbbbb]')$f$, current_setting('test.shop_a'), current_setting('test.member_a')), '23514');
select pg_temp.expect_error(format($f$insert into public.notification_endpoints (shop_id, membership_id, channel, token) values (%L, %L, 'push', 'short')$f$, current_setting('test.shop_a'), current_setting('test.member_a')), '23514');
select pg_temp.expect_error(format($f$insert into public.notification_endpoints (shop_id, membership_id, channel, token) values (%L, %L, 'push', 'ExponentPushToken[cccccccccccccccccccccc]')$f$, current_setting('test.shop_a'), current_setting('test.member_b')), '23503');
select pg_temp.expect_error(format($f$insert into public.notification_endpoints (shop_id, membership_id, channel, token) values (%L, %L, 'push', 'ExponentPushToken[dddddddddddddddddddddd]')$f$, current_setting('test.shop_b'), current_setting('test.member_b')), '42501');
select pg_temp.expect_error($f$select 1 from public.notification_deliveries$f$, '42501');
select pg_temp.expect_error($f$select * from private.notification_recipients(current_setting('test.shop_a')::uuid)$f$, '42501');
reset role;

-- the worker of shop A: reads recipients of its own shop only, reads the token, switches it off, cannot change anything else
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
do $$ begin
  if (select count(*) from private.notification_recipients(current_setting('test.shop_a')::uuid)) <> 1 then raise exception 'shop A should have exactly one recipient'; end if;
  if (select email from private.notification_recipients(current_setting('test.shop_a')::uuid)) <> 'a25@example.test' then raise exception 'the recipient email is wrong'; end if;
  if (select count(*) from private.notification_recipients(current_setting('test.shop_b')::uuid)) <> 0 then raise exception 'a call for another shop must return nothing'; end if;
  if (select count(*) from public.notification_endpoints) <> 1 then raise exception 'worker should read the token'; end if;
end $$;
update public.notification_endpoints set disabled_at = now();
select pg_temp.expect_error($f$update public.notification_endpoints set token = 'ExponentPushToken[eeeeeeeeeeeeeeeeeeeeee]'$f$, '42501');
select pg_temp.expect_error($f$delete from public.notification_endpoints$f$, '42501');
insert into public.notification_deliveries (shop_id, notification_id, membership_id, channel, status) values (current_setting('test.shop_a')::uuid, '90000000-0000-4000-8000-000000000001', current_setting('test.member_a')::uuid, 'email', 'sent');
select pg_temp.expect_error(format($f$insert into public.notification_deliveries (shop_id, notification_id, membership_id, channel, status) values (%L, '90000000-0000-4000-8000-000000000001', %L, 'email', 'sent')$f$, current_setting('test.shop_a'), current_setting('test.member_a')), '23505');
select pg_temp.expect_error(format($f$insert into public.notification_deliveries (shop_id, notification_id, membership_id, channel, status) values (%L, '90000000-0000-4000-8000-000000000001', %L, 'sms', 'sent')$f$, current_setting('test.shop_a'), current_setting('test.member_a')), '23514');
select pg_temp.expect_error(format($f$insert into public.notification_deliveries (shop_id, notification_id, membership_id, channel, status) values (%L, '90000000-0000-4000-8000-000000000001', %L, 'push', 'sent')$f$, current_setting('test.shop_b'), current_setting('test.member_b')), '42501');
select pg_temp.expect_error($f$update public.notification_deliveries set status = 'failed'$f$, '42501');
select pg_temp.expect_error($f$delete from public.notification_deliveries$f$, '42501');
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$ begin
  if (select count(*) from public.notification_deliveries) <> 0 then raise exception 'shop B must not see shop A deliveries'; end if;
  if (select count(*) from public.notification_endpoints) <> 0 then raise exception 'shop B must not see shop A tokens'; end if;
end $$;
reset role;

-- nothing for the signed-in client roles
set local role authenticated;
select pg_temp.expect_error($f$select 1 from public.notification_endpoints$f$, '42501');
select pg_temp.expect_error($f$select 1 from public.notification_deliveries$f$, '42501');
reset role;

rollback;
