-- Phase 23-1: checks for migration 24 (notifications, read marks, preferences).
-- Run by hand against a LOCAL Supabase database after the twenty-four migrations, or through run-all.sh:
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/notifications.sql
-- One transaction, rolled back. Written without a database: NOT run. The setup lines are copied from whatsapp_templates.sql.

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
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a23@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b23@example.test');
insert into public.profiles (user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test23', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test23', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

select set_config('test.member_a', (select id::text from public.memberships where shop_id = current_setting('test.shop_a')::uuid limit 1), true);
select set_config('test.member_b', (select id::text from public.memberships where shop_id = current_setting('test.shop_b')::uuid limit 1), true);

-- the worker of shop A writes notifications (no conversation needed for a kind that has none)
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
insert into public.notifications (shop_id, kind, dedupe_key) values (current_setting('test.shop_a')::uuid, 'template_status', 'k1');
-- phase 28B-3b: the kind `handover` is allowed (migration 20261121150000)
insert into public.notifications (shop_id, kind, dedupe_key) values (current_setting('test.shop_a')::uuid, 'handover', 'k1h');
select pg_temp.expect_error(format($f$insert into public.notifications (shop_id, kind, dedupe_key) values (%L, 'template_status', 'k1')$f$, current_setting('test.shop_a')), '23505');
select pg_temp.expect_error(format($f$insert into public.notifications (shop_id, kind, dedupe_key) values (%L, 'template_status', 'k2')$f$, current_setting('test.shop_b')), '42501');
select pg_temp.expect_error(format($f$insert into public.notifications (shop_id, kind, dedupe_key) values (%L, 'nonsense', 'k3')$f$, current_setting('test.shop_a')), '23514');
select pg_temp.expect_error(format($f$insert into public.notifications (shop_id, kind, dedupe_key) values (%L, 'template_status', '')$f$, current_setting('test.shop_a')), '23514');
select pg_temp.expect_error(format($f$insert into public.notifications (shop_id, kind, conversation_id, dedupe_key) values (%L, 'message_received', '99999999-9999-4999-8999-999999999999', 'k4')$f$, current_setting('test.shop_a')), '23503');
select pg_temp.expect_error($f$update public.notifications set kind = 'message_failed'$f$, '42501');
select pg_temp.expect_error($f$delete from public.notifications$f$, '42501');
reset role;

-- the API of shop A reads, cannot insert; shop B sees nothing
set local role app_api;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
do $$ begin
  if (select count(*) from public.notifications) <> 2 then raise exception 'shop A should see exactly its two notifications'; end if;
end $$;
select pg_temp.expect_error(format($f$insert into public.notifications (shop_id, kind, dedupe_key) values (%L, 'template_status', 'k5')$f$, current_setting('test.shop_a')), '42501');
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$ begin
  if (select count(*) from public.notifications) <> 0 then raise exception 'shop B must not see shop A notifications'; end if;
end $$;
reset role;

-- read marks and preferences: own shop only, valid values only
set local role app_api;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
insert into public.notification_read_marks (shop_id, membership_id, read_up_to) values (current_setting('test.shop_a')::uuid, current_setting('test.member_a')::uuid, now());
update public.notification_read_marks set read_up_to = now() + interval '1 second';
insert into public.notification_preferences (shop_id, membership_id, channel, enabled) values (current_setting('test.shop_a')::uuid, current_setting('test.member_a')::uuid, 'in_app', false);
select pg_temp.expect_error(format($f$insert into public.notification_preferences (shop_id, membership_id, channel, enabled) values (%L, %L, 'in_app', true)$f$, current_setting('test.shop_a'), current_setting('test.member_a')), '23505');
select pg_temp.expect_error(format($f$insert into public.notification_preferences (shop_id, membership_id, channel, enabled) values (%L, %L, 'telegram', true)$f$, current_setting('test.shop_a'), current_setting('test.member_a')), '23514');
-- a member of another shop cannot be given a mark or a preference here (composite foreign key)
select pg_temp.expect_error(format($f$insert into public.notification_read_marks (shop_id, membership_id, read_up_to) values (%L, %L, now())$f$, current_setting('test.shop_a'), current_setting('test.member_b')), '23503');
-- the row of another shop cannot be written (row level security)
select pg_temp.expect_error(format($f$insert into public.notification_preferences (shop_id, membership_id, channel, enabled) values (%L, %L, 'push', true)$f$, current_setting('test.shop_b'), current_setting('test.member_b')), '42501');
select pg_temp.expect_error($f$delete from public.notification_preferences$f$, '42501');
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$ begin
  if (select count(*) from public.notification_preferences) <> 0 then raise exception 'shop B must not see shop A preferences'; end if;
  if (select count(*) from public.notification_read_marks) <> 0 then raise exception 'shop B must not see shop A read marks'; end if;
end $$;
reset role;

-- nothing for the signed-in client roles
set local role authenticated;
select pg_temp.expect_error($f$select 1 from public.notifications$f$, '42501');
select pg_temp.expect_error($f$select 1 from public.notification_preferences$f$, '42501');
reset role;

rollback;
