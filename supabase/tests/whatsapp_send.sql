-- Phase 22C: checks for migration 21 (the external id of an outgoing message is set once, by the worker only).
-- Run by hand against a LOCAL Supabase database after the twenty-one migrations, or through run-all.sh:
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/whatsapp_send.sql
-- One transaction, rolled back. Written without a database: NOT run. The setup lines are copied from whatsapp_connection.sql.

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

insert into auth.users (id, aud, role, email) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a22c@example.test');
insert into public.profiles (user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test22c', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

insert into public.customers (id, shop_id, display_name) values ('00000000-0000-4000-8000-0000000000c1', current_setting('test.shop')::uuid, 'Ayesha');
insert into public.channel_identities (id, shop_id, customer_id, channel_key, external_id)
values ('00000000-0000-4000-8000-0000000000e1', current_setting('test.shop')::uuid, '00000000-0000-4000-8000-0000000000c1', 'whatsapp', '923001234567');
insert into public.conversations (id, shop_id, customer_id, channel_identity_id, channel_key)
values ('00000000-0000-4000-8000-0000000000d1', current_setting('test.shop')::uuid, '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000e1', 'whatsapp');
insert into public.messages (id, shop_id, conversation_id, direction, sender_type, content_type, text, delivery_status)
values ('10000000-0000-4000-8000-000000000001', current_setting('test.shop')::uuid, '00000000-0000-4000-8000-0000000000d1', 'out', 'merchant', 'text', 'hello', 'queued'),
       ('10000000-0000-4000-8000-000000000002', current_setting('test.shop')::uuid, '00000000-0000-4000-8000-0000000000d1', 'out', 'merchant', 'text', 'again', 'queued');
insert into public.messages (id, shop_id, conversation_id, direction, sender_type, content_type, text, delivery_status, external_message_id)
values ('10000000-0000-4000-8000-000000000003', current_setting('test.shop')::uuid, '00000000-0000-4000-8000-0000000000d1', 'in', 'customer', 'text', 'from the customer', 'received', 'wamid.IN1');

-- the worker may set the id of an outgoing message once, together with the delivery change
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop'), true);
update public.messages set external_message_id = 'wamid.OUT1', delivery_status = 'sent' where id = '10000000-0000-4000-8000-000000000001';

-- ... but not change it again, not clear it, not set it on an incoming message
select pg_temp.expect_error($f$update public.messages set external_message_id = 'wamid.OTHER' where id = '10000000-0000-4000-8000-000000000001'$f$, '23514');
select pg_temp.expect_error($f$update public.messages set external_message_id = null where id = '10000000-0000-4000-8000-000000000001'$f$, '23514');
select pg_temp.expect_error($f$update public.messages set external_message_id = 'wamid.IN2' where id = '10000000-0000-4000-8000-000000000003'$f$, '23514');
reset role;

-- the API process may not set it at all (no column grant)
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select pg_temp.expect_error($f$update public.messages set external_message_id = 'wamid.API' where id = '10000000-0000-4000-8000-000000000002'$f$, '42501');
reset role;

-- delivery still only moves forward (the rule of migration 17 is unchanged)
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop'), true);
update public.messages set delivery_status = 'delivered' where id = '10000000-0000-4000-8000-000000000001';
select pg_temp.expect_error($f$update public.messages set delivery_status = 'sent' where id = '10000000-0000-4000-8000-000000000001'$f$, '23514');
reset role;

-- the same external id cannot be given to two messages of one conversation (the key of migration 17)
select pg_temp.expect_error($f$update public.messages set external_message_id = 'wamid.OUT1' where id = '10000000-0000-4000-8000-000000000002'$f$, '23505');

rollback;
