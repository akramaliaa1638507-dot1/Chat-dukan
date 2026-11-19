-- Phase 19A: checks for customers, addresses, channel identities, conversations, messages and media (migration 17).
-- Run by hand against a LOCAL Supabase database after the seventeen migrations:
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/customers.sql
-- One transaction, rolled back. Written without a database: NOT run (owner testing policy: tests run at the final stage).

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
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a19@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b19@example.test');
insert into public.profiles (user_id) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test19', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test19', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- provider events for the link function (inserted as the owner: the backend roles may not write this table)
insert into public.integration_accounts (id, shop_id, provider_type, provider_key, status, external_account_id) values
  ('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', current_setting('test.shop_a')::uuid, 'channel', 'test_hook', 'connected', 'EXT-A19'),
  ('b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1', current_setting('test.shop_b')::uuid, 'channel', 'test_hook', 'connected', 'EXT-B19');
insert into private.webhook_events (id, provider_key, dedupe_key, event_type, integration_account_id, shop_id, signature_verified, body_sha256, payload, status) values
  ('e1000000-0000-4000-8000-0000000000a1', 'test_hook', 'c19-a', 'message', 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', current_setting('test.shop_a')::uuid, true, repeat('ab', 32), '{"n":1}', 'accepted'),
  ('e1000000-0000-4000-8000-0000000000b1', 'test_hook', 'c19-b', 'message', 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1', current_setting('test.shop_b')::uuid, true, repeat('ab', 32), '{"n":2}', 'accepted');

-- ---------------------------------------------------------------- 1. customers, addresses, identities, conversations (shop B first: one customer)
set local role app_api;
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
select set_config('app.actor_type', 'user', true);
insert into public.customers (id, shop_id, display_name, phone_e164) values ('b0000000-0000-4000-8000-0000000000c1', current_setting('test.shop_b')::uuid, 'Bilal', '+923001111111');
insert into public.channel_identities (id, shop_id, customer_id, channel_key, external_id)
values ('b0000000-0000-4000-8000-0000000000f1', current_setting('test.shop_b')::uuid, 'b0000000-0000-4000-8000-0000000000c1', 'whatsapp', '923001111111');
insert into public.conversations (id, shop_id, customer_id, channel_identity_id, channel_key)
values ('b0000000-0000-4000-8000-0000000000d1', current_setting('test.shop_b')::uuid, 'b0000000-0000-4000-8000-0000000000c1', 'b0000000-0000-4000-8000-0000000000f1', 'whatsapp');
reset role;

set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);

insert into public.customers (id, shop_id, display_name, phone_e164, email)
values ('a0000000-0000-4000-8000-0000000000c1', current_setting('test.shop_a')::uuid, 'Ayesha', '+923001111111', 'ayesha@example.test');
insert into public.customers (id, shop_id, display_name) values ('a0000000-0000-4000-8000-0000000000c2', current_setting('test.shop_a')::uuid, 'No phone');

-- the SAME number in shop B is another customer (it exists above); in shop A it is one customer only
select pg_temp.expect_error($q$insert into public.customers (shop_id, phone_e164) values (current_setting('test.shop_a')::uuid, '+923001111111')$q$, '23505');
-- shape: E.164 only, a plausible e-mail, a source from the list, a blank name is not a name
select pg_temp.expect_error($q$insert into public.customers (shop_id, phone_e164) values (current_setting('test.shop_a')::uuid, '03001234567')$q$, '23514');
select pg_temp.expect_error($q$insert into public.customers (shop_id, email) values (current_setting('test.shop_a')::uuid, 'not an email')$q$, '23514');
select pg_temp.expect_error($q$insert into public.customers (shop_id, display_name) values (current_setting('test.shop_a')::uuid, '   ')$q$, '23514');
select pg_temp.expect_error($q$insert into public.customers (shop_id, source) values (current_setting('test.shop_a')::uuid, 'robot')$q$, '23514');

-- another shop's rows are invisible and cannot be written
do $$ begin
  if (select count(*) from public.customers) <> 2 then raise exception 'shop A must see exactly its own two customers'; end if;
  if (select count(*) from public.conversations) <> 0 then raise exception 'shop A must not see the conversation of shop B'; end if;
end $$;
select pg_temp.expect_error(format($q$insert into public.customers (shop_id, display_name) values (%L, 'Sneaky')$q$, current_setting('test.shop_b')), '42501');
-- no delete grant on customers: they are anonymized, never deleted
select pg_temp.expect_error($q$delete from public.customers where id = 'a0000000-0000-4000-8000-0000000000c2'$q$, '42501');
select pg_temp.expect_error($q$update public.customers set shop_id = current_setting('test.shop_b')::uuid where id = 'a0000000-0000-4000-8000-0000000000c2'$q$, '42501');

-- addresses: ten at most, one default
insert into public.customer_addresses (shop_id, customer_id, country_code, city, line1, is_default)
values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000c1', 'PK', 'Lahore', 'House 1', true);
select pg_temp.expect_error($q$insert into public.customer_addresses (shop_id, customer_id, country_code, city, line1, is_default) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000c1', 'PK', 'Karachi', 'House 2', true)$q$, '23505');
insert into public.customer_addresses (shop_id, customer_id, country_code, city, line1)
select current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000c1', 'PK', 'Lahore', 'House ' || g from generate_series(2, 10) g;
select pg_temp.expect_error($q$insert into public.customer_addresses (shop_id, customer_id, country_code, city, line1) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000c1', 'PK', 'Lahore', 'House 11')$q$, '23514');
select pg_temp.expect_error($q$insert into public.customer_addresses (shop_id, customer_id, country_code, city, line1) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000c2', 'ZZ', 'Lahore', 'House 1')$q$, '23503');
-- an address cannot belong to a customer of another shop (composite key)
select pg_temp.expect_error($q$insert into public.customer_addresses (shop_id, customer_id, country_code, city, line1) values (current_setting('test.shop_a')::uuid, 'b0000000-0000-4000-8000-0000000000c1', 'PK', 'Lahore', 'House 1')$q$, '23503');

-- identities and the one thread per identity
insert into public.channel_identities (id, shop_id, customer_id, channel_key, external_id, handle)
values ('a0000000-0000-4000-8000-0000000000f1', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000c1', 'whatsapp', '923001111111', 'Ayesha K');
select pg_temp.expect_error($q$insert into public.channel_identities (shop_id, customer_id, channel_key, external_id) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000c2', 'whatsapp', '923001111111')$q$, '23505');
select pg_temp.expect_error($q$insert into public.channel_identities (shop_id, customer_id, channel_key, external_id) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000c2', 'WhatsApp!', 'x')$q$, '23514');
insert into public.conversations (id, shop_id, customer_id, channel_identity_id, channel_key)
values ('a0000000-0000-4000-8000-0000000000d1', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-0000000000f1', 'whatsapp');
select pg_temp.expect_error($q$insert into public.conversations (shop_id, customer_id, channel_identity_id, channel_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-0000000000f1', 'whatsapp')$q$, '23505');
-- a conversation cannot point at a customer or an identity of another shop
-- (the identity used here has no thread yet: with one that has, the one-thread key answers 23505 before the foreign key is checked)
insert into public.channel_identities (id, shop_id, customer_id, channel_key, external_id)
values ('a0000000-0000-4000-8000-0000000000f2', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000c2', 'whatsapp', '923002222222');
select pg_temp.expect_error($q$insert into public.conversations (shop_id, customer_id, channel_identity_id, channel_key) values (current_setting('test.shop_a')::uuid, 'b0000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-0000000000f2', 'whatsapp')$q$, '23503');
select pg_temp.expect_error($q$insert into public.conversations (shop_id, customer_id, channel_identity_id, channel_key) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000c2', 'b0000000-0000-4000-8000-0000000000f1', 'whatsapp')$q$, '23503');
-- closed_at must match the status
select pg_temp.expect_error($q$update public.conversations set status = 'closed' where id = 'a0000000-0000-4000-8000-0000000000d1'$q$, '23514');
update public.conversations set status = 'closed', closed_at = now() where id = 'a0000000-0000-4000-8000-0000000000d1';

-- ---------------------------------------------------------------- 2. messages and the trigger
insert into public.messages (id, shop_id, conversation_id, direction, sender_type, external_message_id, content_type, text, delivery_status)
values ('a0000000-0000-4000-8000-0000000000a1', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000d1', 'in', 'customer', 'wamid.1', 'text', 'Salam', 'received');
do $$ declare c record; begin
  select * into c from public.conversations where id = 'a0000000-0000-4000-8000-0000000000d1';
  if c.unread_count <> 1 then raise exception 'an incoming message must raise the unread count (got %)', c.unread_count; end if;
  if c.last_message_at is null or c.last_inbound_at is null then raise exception 'the trigger must set last_message_at and last_inbound_at'; end if;
  if c.status <> 'open' or c.closed_at is not null then raise exception 'an incoming message must re-open a closed conversation'; end if;
end $$;
-- the same external message id is stored once
select pg_temp.expect_error($q$insert into public.messages (shop_id, conversation_id, direction, sender_type, external_message_id, content_type, text, delivery_status) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000d1', 'in', 'customer', 'wamid.1', 'text', 'Salam again', 'received')$q$, '23505');
-- an outgoing message does not raise the unread count; the same client key is stored once
insert into public.messages (id, shop_id, conversation_id, direction, sender_type, client_key, content_type, text, delivery_status)
values ('a0000000-0000-4000-8000-0000000000a2', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000d1', 'out', 'merchant', '30000000-0000-4000-8000-000000000001', 'text', 'Wa alaikum salam', 'queued');
do $$ begin
  if (select unread_count from public.conversations where id = 'a0000000-0000-4000-8000-0000000000d1') <> 1 then raise exception 'an outgoing message must not change the unread count'; end if;
end $$;
select pg_temp.expect_error($q$insert into public.messages (shop_id, conversation_id, direction, sender_type, client_key, content_type, text, delivery_status) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000d1', 'out', 'merchant', '30000000-0000-4000-8000-000000000001', 'text', 'twice', 'queued')$q$, '23505');
-- rules of shape
select pg_temp.expect_error($q$insert into public.messages (shop_id, conversation_id, direction, sender_type, content_type, text, delivery_status) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000d1', 'out', 'customer', 'text', 'x', 'queued')$q$, '23514');
select pg_temp.expect_error($q$insert into public.messages (shop_id, conversation_id, direction, sender_type, content_type, text, delivery_status) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000d1', 'in', 'customer', 'text', 'x', 'queued')$q$, '23514');
select pg_temp.expect_error($q$insert into public.messages (shop_id, conversation_id, direction, sender_type, content_type, delivery_status) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000d1', 'in', 'customer', 'text', 'received')$q$, '23514');
select pg_temp.expect_error($q$insert into public.messages (shop_id, conversation_id, direction, sender_type, content_type, text, delivery_status, throttled) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000d1', 'out', 'ai', 'text', 'x', 'queued', true)$q$, '23514');
select pg_temp.expect_error($q$insert into public.messages (shop_id, conversation_id, direction, sender_type, content_type, text, delivery_status) values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000d1', 'out', 'ai', 'text', repeat('x', 4097), 'queued')$q$, '23514');
-- a message cannot sit in a conversation of another shop
select pg_temp.expect_error($q$insert into public.messages (shop_id, conversation_id, direction, sender_type, content_type, text, delivery_status) values (current_setting('test.shop_a')::uuid, 'b0000000-0000-4000-8000-0000000000d1', 'in', 'customer', 'text', 'x', 'received')$q$, '23503');
-- written once: the text cannot be updated (no grant), delivery moves forward only
select pg_temp.expect_error($q$update public.messages set text = 'edited' where id = 'a0000000-0000-4000-8000-0000000000a2'$q$, '42501');
select pg_temp.expect_error($q$update public.messages set delivery_status = 'sent' where id = 'a0000000-0000-4000-8000-0000000000a1'$q$, '23514');
update public.messages set delivery_status = 'sent' where id = 'a0000000-0000-4000-8000-0000000000a2';
update public.messages set delivery_status = 'delivered', delivered_at = now() where id = 'a0000000-0000-4000-8000-0000000000a2';
select pg_temp.expect_error($q$update public.messages set delivery_status = 'queued' where id = 'a0000000-0000-4000-8000-0000000000a2'$q$, '23514');
update public.messages set delivery_status = 'read', read_at = now() where id = 'a0000000-0000-4000-8000-0000000000a2';
select pg_temp.expect_error($q$update public.messages set delivery_status = 'delivered' where id = 'a0000000-0000-4000-8000-0000000000a2'$q$, '23514');

-- ---------------------------------------------------------------- 3. media metadata
insert into public.message_media (id, shop_id, kind, mime, size_bytes, storage_path, transcript)
values ('a0000000-0000-4000-8000-0000000000e1', current_setting('test.shop_a')::uuid, 'audio', 'audio/ogg', 20000, current_setting('test.shop_a') || '/voice/1.ogg', 'do kilo chawal');
select pg_temp.expect_error($q$insert into public.message_media (shop_id, kind, mime, size_bytes, storage_path) values (current_setting('test.shop_a')::uuid, 'audio', 'audio/ogg', 1, current_setting('test.shop_b') || '/voice/2.ogg')$q$, '23514');
select pg_temp.expect_error($q$insert into public.message_media (shop_id, kind, mime, size_bytes, storage_path) values (current_setting('test.shop_a')::uuid, 'audio', 'not a mime', 1, current_setting('test.shop_a') || '/x')$q$, '23514');
select pg_temp.expect_error($q$insert into public.message_media (shop_id, kind, mime, size_bytes, storage_path) values (current_setting('test.shop_a')::uuid, 'audio', 'audio/ogg', 999999999, current_setting('test.shop_a') || '/x')$q$, '23514');
insert into public.messages (shop_id, conversation_id, direction, sender_type, external_message_id, content_type, media_id, delivery_status)
values (current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000d1', 'in', 'customer', 'wamid.voice', 'audio', 'a0000000-0000-4000-8000-0000000000e1', 'received');
-- the file state and its time go together; a row is never deleted by the API or the worker (the storage job of a later phase does that)
select pg_temp.expect_error($q$update public.message_media set file_state = 'pending_delete' where id = 'a0000000-0000-4000-8000-0000000000e1'$q$, '23514');
update public.message_media set file_state = 'pending_delete', delete_requested_at = now(), transcript = null where id = 'a0000000-0000-4000-8000-0000000000e1';
select pg_temp.expect_error($q$delete from public.message_media where id = 'a0000000-0000-4000-8000-0000000000e1'$q$, '42501');
select pg_temp.expect_error($q$update public.message_media set storage_path = current_setting('test.shop_a') || '/other' where id = 'a0000000-0000-4000-8000-0000000000e1'$q$, '42501');

-- ---------------------------------------------------------------- 4. erasure shape: anonymize a customer, delete the rest
update public.customers set display_name = null, phone_e164 = null, email = null, anonymized_at = now() where id = 'a0000000-0000-4000-8000-0000000000c1';
-- an anonymized customer cannot be changed again and cannot get personal data back
select pg_temp.expect_error($q$update public.customers set display_name = 'Back again' where id = 'a0000000-0000-4000-8000-0000000000c1'$q$, '23514');
select pg_temp.expect_error($q$update public.customers set anonymized_at = null where id = 'a0000000-0000-4000-8000-0000000000c1'$q$, '23514');
-- a customer cannot be marked anonymized while still holding personal data
select pg_temp.expect_error($q$update public.customers set anonymized_at = now() where id = 'a0000000-0000-4000-8000-0000000000c2'$q$, '23514');
-- deleting the identity takes its thread and the messages with it (what the erasure handler relies on)
delete from public.channel_identities where id = 'a0000000-0000-4000-8000-0000000000f1';
do $$ begin
  if (select count(*) from public.conversations where customer_id = 'a0000000-0000-4000-8000-0000000000c1') <> 0 then raise exception 'the conversation must go with its identity'; end if;
  if (select count(*) from public.messages where shop_id = current_setting('test.shop_a')::uuid) <> 0 then raise exception 'the messages must go with the conversation'; end if;
  if (select count(*) from public.message_media where id = 'a0000000-0000-4000-8000-0000000000e1') <> 1 then raise exception 'the media row must stay until its file is gone'; end if;
end $$;
reset role;

-- ---------------------------------------------------------------- 5. foreign keys of earlier phases now hold
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error($q$insert into public.consent_records (shop_id, subject_type, customer_id, purpose, granted, channel, text_version, source, recorded_by) values (current_setting('test.shop_a')::uuid, 'customer', 'a0000000-0000-4000-8000-0000000000ff', 'marketing', true, 'whatsapp', 'privacy-2026-11', 'merchant_recorded', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$, '23503');
select pg_temp.expect_error($q$insert into public.consent_records (shop_id, subject_type, customer_id, purpose, granted, channel, text_version, source, recorded_by) values (current_setting('test.shop_a')::uuid, 'customer', 'b0000000-0000-4000-8000-0000000000c1', 'marketing', true, 'whatsapp', 'privacy-2026-11', 'merchant_recorded', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$, '23503');
insert into public.consent_records (shop_id, subject_type, customer_id, purpose, granted, channel, text_version, source, recorded_by)
values (current_setting('test.shop_a')::uuid, 'customer', 'a0000000-0000-4000-8000-0000000000c1', 'marketing', true, 'whatsapp', 'privacy-2026-11', 'merchant_recorded', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
select pg_temp.expect_error($q$insert into public.data_requests (shop_id, type, customer_id, requested_by) values (current_setting('test.shop_a')::uuid, 'export', 'a0000000-0000-4000-8000-0000000000ff', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$, '23503');
reset role;

-- ---------------------------------------------------------------- 6. linking a provider event to a customer
set local role app_api;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select pg_temp.expect_error($q$select private.link_webhook_event_customer('e1000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-0000000000c2')$q$, '42501');
reset role;
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'system', true);
do $$ begin
  if not private.link_webhook_event_customer('e1000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-0000000000c2') then raise exception 'an event of this shop must link to a customer of this shop'; end if;
  if not private.link_webhook_event_customer('e1000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-0000000000c2') then raise exception 'linking the same customer twice must be harmless'; end if;
  if private.link_webhook_event_customer('e1000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-0000000000c1') then raise exception 'an event that names a customer must not be moved to another'; end if;
  if private.link_webhook_event_customer('e1000000-0000-4000-8000-0000000000b1', 'a0000000-0000-4000-8000-0000000000c2') then raise exception 'an event of another shop must not be linked'; end if;
  if private.link_webhook_event_customer('e1000000-0000-4000-8000-0000000000a1', 'b0000000-0000-4000-8000-0000000000c1') then raise exception 'a customer of another shop must not be linked'; end if;
end $$;
select set_config('app.shop_id', '', true);
do $$ begin
  if private.link_webhook_event_customer('e1000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-0000000000c2') then raise exception 'without a shop in the transaction nothing may be linked'; end if;
end $$;
reset role;
do $$ begin
  if (select customer_id from private.webhook_events where id = 'e1000000-0000-4000-8000-0000000000a1') <> 'a0000000-0000-4000-8000-0000000000c2' then raise exception 'the link was not stored'; end if;
  if (select customer_id from private.webhook_events where id = 'e1000000-0000-4000-8000-0000000000b1') is not null then raise exception 'the other shop event must stay unlinked'; end if;
end $$;

-- ---------------------------------------------------------------- 7. the browser roles see none of it
set local role authenticated;
select pg_temp.expect_error($q$select * from public.customers$q$, '42501');
select pg_temp.expect_error($q$select * from public.messages$q$, '42501');
reset role;
set local role anon;
select pg_temp.expect_error($q$select * from public.conversations$q$, '42501');
reset role;

rollback;
select 'customers.sql: all checks passed';
