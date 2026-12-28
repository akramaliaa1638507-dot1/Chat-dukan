-- Phase 221, migration 84: one Messenger page or Instagram account belongs to one shop at a time. Forward-only. NOT run yet.
-- Same rule as for WhatsApp numbers and Telegram bots: the webhook finds its shop by this id.
create unique index integration_accounts_meta_account_key
  on public.integration_accounts (provider_key, external_account_id)
  where provider_key in ('messenger', 'instagram') and external_account_id is not null and status in ('pending', 'connected', 'error');
