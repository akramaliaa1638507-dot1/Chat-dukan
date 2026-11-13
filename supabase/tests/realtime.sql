-- Phase 20: checks for the inbox signals (migration 18). Needs Supabase Realtime (the `realtime` schema).
-- Run by hand against a LOCAL Supabase database after the eighteen migrations, or through run-all.sh:
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/realtime.sql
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
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a20@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b20@example.test'),
       ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'authenticated', 'authenticated', 'c20@example.test');
insert into public.profiles (user_id) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), ('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test20', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test20', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- user C is a member of shop A through a custom role that has NO permission
insert into public.roles (id, shop_id, key, name) values ('cc000000-0000-4000-8000-0000000000e1', current_setting('test.shop_a')::uuid, 'no_perms_20', 'No permissions');
insert into public.memberships (shop_id, user_id, role_id) values (current_setting('test.shop_a')::uuid, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'cc000000-0000-4000-8000-0000000000e1');

-- ---------------------------------------------------------------- 1. signals are sent, with ids only
select set_config('test.topic_a', 'shop:' || current_setting('test.shop_a') || ':inbox', true);
select set_config('test.topic_b', 'shop:' || current_setting('test.shop_b') || ':inbox', true);
delete from realtime.messages where topic in (current_setting('test.topic_a'), current_setting('test.topic_b'));

set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
insert into public.customers (id, shop_id, display_name, phone_e164) values ('a0000000-0000-4000-8000-0000000000c1', current_setting('test.shop_a')::uuid, 'Ayesha Secret', '+923001234567');
insert into public.channel_identities (id, shop_id, customer_id, channel_key, external_id)
values ('a0000000-0000-4000-8000-0000000000f1', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000c1', 'whatsapp', '923001234567');
insert into public.conversations (id, shop_id, customer_id, channel_identity_id, channel_key)
values ('a0000000-0000-4000-8000-0000000000d1', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-0000000000f1', 'whatsapp');
insert into public.messages (id, shop_id, conversation_id, direction, sender_type, content_type, text, delivery_status)
values ('a0000000-0000-4000-8000-0000000000a1', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000d1', 'in', 'customer', 'text', 'my secret order note', 'received');
reset role;

do $$
declare n int;
begin
  select count(*) into n from realtime.messages where topic = current_setting('test.topic_a') and event = 'changed' and private;
  if n < 3 then raise exception 'expected signals for customer, conversation and message on the shop A channel, got %', n; end if;
  select count(*) into n from realtime.messages where topic = current_setting('test.topic_a') and payload->>'kind' = 'message' and payload->>'id' = 'a0000000-0000-4000-8000-0000000000d1';
  if n <> 1 then raise exception 'expected exactly one message signal naming the conversation, got %', n; end if;
  -- a signal never carries a name, a phone number or message text
  select count(*) into n from realtime.messages where topic = current_setting('test.topic_a')
    and (payload::text ilike '%Secret%' or payload::text like '%92300%' or payload::text ilike '%order note%');
  if n <> 0 then raise exception 'a signal carried personal data'; end if;
  select count(*) into n from realtime.messages where topic = current_setting('test.topic_a') and (select count(*) from jsonb_object_keys(payload)) <> 2;
  if n <> 0 then raise exception 'a signal must hold only kind and id'; end if;
  -- nothing went to shop B's channel
  select count(*) into n from realtime.messages where topic = current_setting('test.topic_b');
  if n <> 0 then raise exception 'shop B channel got % signals from shop A work', n; end if;
end $$;

-- an update that changes nothing a screen shows sends nothing
delete from realtime.messages where topic = current_setting('test.topic_a');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
update public.conversations set language_code = 'ur' where id = 'a0000000-0000-4000-8000-0000000000d1';
reset role;
do $$
declare n int;
begin
  select count(*) into n from realtime.messages where topic = current_setting('test.topic_a');
  if n <> 0 then raise exception 'a language change must not send a signal, got %', n; end if;
end $$;
-- but a status change does
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
update public.conversations set status = 'closed', closed_at = now() where id = 'a0000000-0000-4000-8000-0000000000d1';
reset role;
do $$
declare n int;
begin
  select count(*) into n from realtime.messages where topic = current_setting('test.topic_a') and payload->>'kind' = 'conversation';
  if n <> 1 then raise exception 'a status change must send one conversation signal, got %', n; end if;
end $$;

-- ---------------------------------------------------------------- 2. who may listen
select set_config('realtime.topic', current_setting('test.topic_a'), true);

-- owner of shop A: yes
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
do $$
declare n int;
begin
  select count(*) into n from realtime.messages;
  if n < 1 then raise exception 'the owner of shop A must receive the signals of shop A, got %', n; end if;
end $$;

-- owner of shop B on shop A's topic: nothing
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","role":"authenticated"}', true);
do $$
declare n int;
begin
  select count(*) into n from realtime.messages;
  if n <> 0 then raise exception 'a member of another shop received % signals', n; end if;
end $$;

-- member of shop A WITHOUT conversations.read: nothing
select set_config('request.jwt.claims', '{"sub":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","role":"authenticated"}', true);
do $$
declare n int;
begin
  select count(*) into n from realtime.messages;
  if n <> 0 then raise exception 'a member without conversations.read received % signals', n; end if;
end $$;

-- a client can not send (no insert policy)
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
select pg_temp.expect_error($q$insert into realtime.messages (topic, extension, payload, event, private) values (current_setting('realtime.topic'), 'broadcast', '{"kind":"fake"}', 'changed', true)$q$, '42501');
reset role;

-- malformed topics never match (and never raise an error from the uuid cast)
select set_config('realtime.topic', 'shop:not-a-uuid:inbox', true);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","role":"authenticated"}', true);
do $$
declare n int;
begin
  select count(*) into n from realtime.messages;
  if n <> 0 then raise exception 'a malformed topic matched'; end if;
end $$;
reset role;

-- the helper itself
do $$
begin
  if private.can_listen_inbox(null) or private.can_listen_inbox('') or private.can_listen_inbox('shop:' || current_setting('test.shop_a') || ':other') then
    raise exception 'can_listen_inbox accepted a wrong topic';
  end if;
end $$;

rollback;
select 'realtime signals ok';
