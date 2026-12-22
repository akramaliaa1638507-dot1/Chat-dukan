-- Phase 166: checks for migration 20261227120000_telegram_bot_unique.sql.
--   psql "<local connection string>" -v ON_ERROR_STOP=1 -f supabase/tests/telegram_bot_unique.sql
-- One transaction, rolled back. Written without a database: NOT run yet.
begin;

insert into public.shops (id, name, slug, business_country, default_language, default_currency, timezone, status) values
  ('64000000-0000-4000-8000-000000000001', 'T one', 'tg-one', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active'),
  ('64000000-0000-4000-8000-000000000002', 'T two', 'tg-two', 'PK', 'ur', 'PKR', 'Asia/Karachi', 'active');

insert into public.integration_accounts (shop_id, provider_type, provider_key, status, external_account_id)
  values ('64000000-0000-4000-8000-000000000001', 'channel', 'telegram', 'connected', '123456789');

-- A second shop cannot take the same bot while the first may still receive.
do $$
begin
  insert into public.integration_accounts (shop_id, provider_type, provider_key, status, external_account_id)
    values ('64000000-0000-4000-8000-000000000002', 'channel', 'telegram', 'pending', '123456789');
  raise exception 'the second shop must be refused';
exception when unique_violation then null;
end $$;

-- A different bot is fine; the same id under another provider key is fine.
insert into public.integration_accounts (shop_id, provider_type, provider_key, status, external_account_id) values
  ('64000000-0000-4000-8000-000000000002', 'channel', 'telegram', 'connected', '987654321'),
  ('64000000-0000-4000-8000-000000000002', 'channel', 'othertg', 'connected', '123456789');

-- A revoked account frees the bot.
update public.integration_accounts set status = 'revoked' where shop_id = '64000000-0000-4000-8000-000000000001' and provider_key = 'telegram';
insert into public.integration_accounts (shop_id, provider_type, provider_key, status, external_account_id)
  values ('64000000-0000-4000-8000-000000000002', 'channel', 'telegram', 'pending', '123456789');

rollback;
