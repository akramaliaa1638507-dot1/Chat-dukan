-- Phase 22D: checks for migration 22 (whatsapp_templates and the template columns of messages).
-- Run by hand against a LOCAL Supabase database after the twenty-two migrations, or through run-all.sh:
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/whatsapp_templates.sql
-- One transaction, rolled back. Written without a database: NOT run. The setup lines are copied from whatsapp_send.sql.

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
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'authenticated', 'authenticated', 'a22d@example.test'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'authenticated', 'authenticated', 'b22d@example.test');
insert into public.profiles (user_id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
set local role app_api;
select set_config('app.user_id', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true);
select set_config('test.shop_a', private.create_shop('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Shop A', 'shop-a-test22d', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
select set_config('app.user_id', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true);
select set_config('test.shop_b', private.create_shop('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Shop B', 'shop-b-test22d', 'PK', 'ur', 'PKR', 'Asia/Karachi')::text, true);
reset role;

insert into public.integration_accounts (id, shop_id, provider_type, provider_key, status, external_account_id)
values ('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', current_setting('test.shop_a')::uuid, 'channel', 'whatsapp', 'connected', '5550001'),
       ('b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1', current_setting('test.shop_b')::uuid, 'channel', 'whatsapp', 'connected', '5550002');

-- as shop A's API: insert a template, see only own rows
set local role app_api;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
insert into public.whatsapp_templates (id, shop_id, integration_account_id, name, language_code, category, body, status)
values ('70000000-0000-4000-8000-000000000001', current_setting('test.shop_a')::uuid, 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 'order_ready', 'en', 'utility', 'Hello {{1}}', 'approved');
do $$ begin
  if (select count(*) from public.whatsapp_templates) <> 1 then raise exception 'shop A should see exactly its template'; end if;
end $$;

-- the same name and language of the same number is refused (23505)
select pg_temp.expect_error(format($f$insert into public.whatsapp_templates (shop_id, integration_account_id, name, language_code, category, body) values (%L, 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 'order_ready', 'en', 'utility', 'x')$f$, current_setting('test.shop_a')), '23505');
-- another shop's id in the row is refused by row level security (42501), and so is another shop's number (23503: no such account in this shop)
select pg_temp.expect_error(format($f$insert into public.whatsapp_templates (shop_id, integration_account_id, name, language_code, category, body) values (%L, 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1', 'x_y', 'en', 'utility', 'x')$f$, current_setting('test.shop_b')), '42501');
select pg_temp.expect_error(format($f$insert into public.whatsapp_templates (shop_id, integration_account_id, name, language_code, category, body) values (%L, 'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1', 'x_y', 'en', 'utility', 'x')$f$, current_setting('test.shop_a')), '23503');
-- bad values: name with capitals, language, category, status, empty body (23514)
select pg_temp.expect_error(format($f$insert into public.whatsapp_templates (shop_id, integration_account_id, name, language_code, category, body) values (%L, 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 'Order', 'en', 'utility', 'x')$f$, current_setting('test.shop_a')), '23514');
select pg_temp.expect_error(format($f$insert into public.whatsapp_templates (shop_id, integration_account_id, name, language_code, category, body) values (%L, 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 'ok_name', 'english', 'utility', 'x')$f$, current_setting('test.shop_a')), '23514');
select pg_temp.expect_error(format($f$insert into public.whatsapp_templates (shop_id, integration_account_id, name, language_code, category, body) values (%L, 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 'ok_name', 'en', 'spam', 'x')$f$, current_setting('test.shop_a')), '23514');
select pg_temp.expect_error(format($f$insert into public.whatsapp_templates (shop_id, integration_account_id, name, language_code, category, body) values (%L, 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1', 'ok_name', 'en', 'utility', '')$f$, current_setting('test.shop_a')), '23514');
-- no delete for the API role
select pg_temp.expect_error($f$delete from public.whatsapp_templates$f$, '42501');
reset role;

-- shop B's API sees none of shop A's templates and cannot change them
set local role app_api;
select set_config('app.shop_id', current_setting('test.shop_b'), true);
do $$ begin
  if (select count(*) from public.whatsapp_templates) <> 0 then raise exception 'shop B must not see shop A templates'; end if;
  update public.whatsapp_templates set status = 'rejected';
  if (select status from public.whatsapp_templates where false) is not null then raise exception 'unreachable'; end if;
end $$;
reset role;
do $$ begin
  if (select status from public.whatsapp_templates where id = '70000000-0000-4000-8000-000000000001') <> 'approved' then raise exception 'shop B changed shop A template'; end if;
end $$;

-- the worker reads but does not write templates
set local role app_worker;
select set_config('app.shop_id', current_setting('test.shop_a'), true);
do $$ begin
  if (select count(*) from public.whatsapp_templates) <> 1 then raise exception 'worker should read the template of the shop in its context'; end if;
end $$;
select pg_temp.expect_error($f$update public.whatsapp_templates set status = 'rejected'$f$, '42501');
reset role;

-- messages: template_id and template_params go together, params are a short array, the template must be this shop's
insert into public.customers (id, shop_id, display_name) values ('00000000-0000-4000-8000-0000000000c1', current_setting('test.shop_a')::uuid, 'Ayesha');
insert into public.channel_identities (id, shop_id, customer_id, channel_key, external_id)
values ('00000000-0000-4000-8000-0000000000e1', current_setting('test.shop_a')::uuid, '00000000-0000-4000-8000-0000000000c1', 'whatsapp', '923001234567');
insert into public.conversations (id, shop_id, customer_id, channel_identity_id, channel_key)
values ('00000000-0000-4000-8000-0000000000d1', current_setting('test.shop_a')::uuid, '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000e1', 'whatsapp');
insert into public.messages (shop_id, conversation_id, direction, sender_type, content_type, text, delivery_status, template_id, template_params)
values (current_setting('test.shop_a')::uuid, '00000000-0000-4000-8000-0000000000d1', 'out', 'merchant', 'template', 'Hello Ayesha', 'queued', '70000000-0000-4000-8000-000000000001', '["Ayesha"]'::jsonb);
select pg_temp.expect_error(format($f$insert into public.messages (shop_id, conversation_id, direction, sender_type, content_type, text, delivery_status, template_id) values (%L, '00000000-0000-4000-8000-0000000000d1', 'out', 'merchant', 'template', 'x', 'queued', '70000000-0000-4000-8000-000000000001')$f$, current_setting('test.shop_a')), '23514');
select pg_temp.expect_error(format($f$insert into public.messages (shop_id, conversation_id, direction, sender_type, content_type, text, delivery_status, template_id, template_params) values (%L, '00000000-0000-4000-8000-0000000000d1', 'out', 'merchant', 'template', 'x', 'queued', '70000000-0000-4000-8000-000000000001', '{"a":1}'::jsonb)$f$, current_setting('test.shop_a')), '23514');
select pg_temp.expect_error(format($f$insert into public.messages (shop_id, conversation_id, direction, sender_type, content_type, text, delivery_status, template_id, template_params) values (%L, '00000000-0000-4000-8000-0000000000d1', 'out', 'merchant', 'template', 'x', 'queued', '70000000-0000-4000-8000-0000000000ff', '[]'::jsonb)$f$, current_setting('test.shop_a')), '23503');

rollback;
