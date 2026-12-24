-- Phase 22F-1: checks for migration 23 (media_id set once, the state `deleted`, the delete guard, the pending-media shop list, the bucket).
-- Run by hand against a LOCAL Supabase database after all migrations:
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/media_storage.sql
-- One transaction, rolled back. Written without a database: NOT run by its author.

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
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a22f@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b22f@example.test');
insert into public.profiles (user_id) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test22f', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test22f', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

-- ---------------------------------------------------------------- 1. the bucket (only if the storage schema exists)
do $$ begin
  if to_regclass('storage.buckets') is not null and exists (select 1 from storage.buckets where id = 'customer-media') then
    if (select public from storage.buckets where id = 'customer-media') is distinct from false then
      raise exception 'the bucket customer-media must be private';
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------- fixtures: one customer and one conversation in shop A
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
insert into public.customers (id, shop_id, display_name, phone_e164) values ('a0000000-0000-4000-8000-0000000000c1', current_setting('test.shop_a')::uuid, 'Ayesha', '+923001111111');
insert into public.channel_identities (id, shop_id, customer_id, channel_key, external_id)
values ('a0000000-0000-4000-8000-0000000000f1', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000c1', 'whatsapp', '923001111111');
insert into public.conversations (id, shop_id, customer_id, channel_identity_id, channel_key)
values ('a0000000-0000-4000-8000-0000000000d1', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-0000000000f1', 'whatsapp');
reset role;

-- ---------------------------------------------------------------- 2. the worker stores a message, then its file row, then points the message at it (once)
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'system', true);

insert into public.messages (id, shop_id, conversation_id, direction, sender_type, external_message_id, content_type, text, delivery_status) values
  ('a0000000-0000-4000-8000-0000000000a1', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000d1', 'in', 'customer', 'wamid.m1', 'image', '[image]', 'received'),
  ('a0000000-0000-4000-8000-0000000000a2', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000d1', 'in', 'customer', 'wamid.m2', 'image', '[image]', 'received');
insert into public.messages (id, shop_id, conversation_id, direction, sender_type, content_type, text, delivery_status)
values ('a0000000-0000-4000-8000-0000000000a3', current_setting('test.shop_a')::uuid, 'a0000000-0000-4000-8000-0000000000d1', 'out', 'system', 'text', 'hello', 'queued');
insert into public.message_media (id, shop_id, kind, mime, size_bytes, storage_path) values
  ('a0000000-0000-4000-8000-0000000000e1', current_setting('test.shop_a')::uuid, 'image', 'image/jpeg', 1000, current_setting('test.shop_a') || '/m1'),
  ('a0000000-0000-4000-8000-0000000000e2', current_setting('test.shop_a')::uuid, 'image', 'image/jpeg', 1000, current_setting('test.shop_a') || '/m2'),
  ('a0000000-0000-4000-8000-0000000000e3', current_setting('test.shop_a')::uuid, 'image', 'image/jpeg', 1000, current_setting('test.shop_a') || '/m3');

update public.messages set media_id = 'a0000000-0000-4000-8000-0000000000e1' where id = 'a0000000-0000-4000-8000-0000000000a1';
-- once: not another file, not back to empty, and not on an outgoing message
select pg_temp.expect_error($q$update public.messages set media_id = 'a0000000-0000-4000-8000-0000000000e2' where id = 'a0000000-0000-4000-8000-0000000000a1'$q$, '23514');
select pg_temp.expect_error($q$update public.messages set media_id = null where id = 'a0000000-0000-4000-8000-0000000000a1'$q$, '23514');
select pg_temp.expect_error($q$update public.messages set media_id = 'a0000000-0000-4000-8000-0000000000e2' where id = 'a0000000-0000-4000-8000-0000000000a3'$q$, '23514');
-- the text of a message stays frozen (no column grant)
select pg_temp.expect_error($q$update public.messages set text = 'edited' where id = 'a0000000-0000-4000-8000-0000000000a2'$q$, '42501');
update public.messages set media_id = 'a0000000-0000-4000-8000-0000000000e2' where id = 'a0000000-0000-4000-8000-0000000000a2';

-- ---------------------------------------------------------------- 3. the order of the file states (the row e3 has no message)
select pg_temp.expect_error($q$update public.message_media set file_state = 'deleted', delete_requested_at = now() where id = 'a0000000-0000-4000-8000-0000000000e3'$q$, '23514');
update public.message_media set file_state = 'pending_delete', delete_requested_at = now() where id = 'a0000000-0000-4000-8000-0000000000e3';
select pg_temp.expect_error($q$update public.message_media set file_state = 'stored', delete_requested_at = null where id = 'a0000000-0000-4000-8000-0000000000e3'$q$, '23514');
-- a row whose file may still exist is not deleted
select pg_temp.expect_error($q$delete from public.message_media where id = 'a0000000-0000-4000-8000-0000000000e3'$q$, '23514');
do $$ declare n integer; begin
  select count(*) into n from private.list_shops_with_pending_media(null, 10) where shop_id = current_setting('test.shop_a')::uuid;
  if n <> 1 then raise exception 'shop A must be listed once while it has a file to delete (got %)', n; end if;
end $$;
update public.message_media set file_state = 'deleted' where id = 'a0000000-0000-4000-8000-0000000000e3';
do $$ declare n integer; begin
  select count(*) into n from private.list_shops_with_pending_media(null, 10) where shop_id = current_setting('test.shop_a')::uuid;
  if n <> 0 then raise exception 'shop A must not be listed once its files are gone (got %)', n; end if;
end $$;
select pg_temp.expect_error($q$update public.message_media set file_state = 'pending_delete' where id = 'a0000000-0000-4000-8000-0000000000e3'$q$, '23514');
delete from public.message_media where id = 'a0000000-0000-4000-8000-0000000000e3';
-- a row that a message still points at cannot go, even when its file is gone
update public.message_media set file_state = 'pending_delete', delete_requested_at = now() where id = 'a0000000-0000-4000-8000-0000000000e1';
update public.message_media set file_state = 'deleted' where id = 'a0000000-0000-4000-8000-0000000000e1';
select pg_temp.expect_error($q$delete from public.message_media where id = 'a0000000-0000-4000-8000-0000000000e1'$q$, '23503');
reset role;

-- ---------------------------------------------------------------- 4. what a person's request (the API) may not do
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('app.shop_id', current_setting('test.shop_a'), true);
select set_config('app.actor_type', 'user', true);
select pg_temp.expect_error($q$update public.messages set media_id = 'a0000000-0000-4000-8000-0000000000e2' where id = 'a0000000-0000-4000-8000-0000000000a3'$q$, '42501');
select pg_temp.expect_error($q$delete from public.message_media where id = 'a0000000-0000-4000-8000-0000000000e2'$q$, '42501');
update public.message_media set file_state = 'pending_delete', delete_requested_at = now() where id = 'a0000000-0000-4000-8000-0000000000e2';
select pg_temp.expect_error($q$update public.message_media set file_state = 'deleted' where id = 'a0000000-0000-4000-8000-0000000000e2'$q$, 'CD020');
select pg_temp.expect_error($q$select * from private.list_shops_with_pending_media(null, 10)$q$, '42501');
reset role;

-- ---------------------------------------------------------------- 5. the worker of another shop sees none of it; the browser roles see none of it
set local role app_worker;
select set_config('app.user_id', '', true);
select set_config('app.shop_id', current_setting('test.shop_b'), true);
select set_config('app.actor_type', 'system', true);
do $$ begin
  if (select count(*) from public.message_media) <> 0 then raise exception 'shop B must not see the media of shop A'; end if;
end $$;
reset role;
set local role authenticated;
select pg_temp.expect_error($q$select * from public.message_media$q$, '42501');
select pg_temp.expect_error($q$select * from private.list_shops_with_pending_media(null, 10)$q$, '42501');
reset role;

rollback;
select 'media_storage.sql: all checks passed';
