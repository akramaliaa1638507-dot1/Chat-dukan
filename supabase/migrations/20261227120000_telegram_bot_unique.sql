-- Phase 166 (migration 64): ONE TELEGRAM BOT BELONGS TO ONE SHOP AT A TIME (docs/14). Forward-only. Written without a database: NOT run yet.
-- The webhook of a Telegram bot finds its shop from the bot id (integration_accounts.external_account_id, the number in front of the colon of the bot token).
-- The existing key (shop_id, provider_key, external_account_id) only stops the SAME shop from adding it twice. If a second shop connected the same bot, the inbox would
-- find two accounts and nobody would receive anything. This index refuses the second shop at the moment of connecting (SQLSTATE 23505; the service answers 409).
-- It counts the states that may still receive messages. A disabled or revoked account frees the bot. Same rule as migration 20261117 for WhatsApp numbers.
create unique index integration_accounts_telegram_bot_key
  on public.integration_accounts (external_account_id)
  where provider_key = 'telegram' and external_account_id is not null and status in ('pending', 'connected', 'error');
