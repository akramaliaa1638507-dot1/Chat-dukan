-- Phase 22B: one WhatsApp number belongs to one shop at a time.
--
-- The webhook of a WhatsApp number finds its shop from the number's id (integration_accounts.external_account_id). The existing key
-- (shop_id, provider_key, external_account_id) only stops the SAME shop from adding it twice. If a second shop connected the same number, the
-- inbox would find two accounts and store every event unresolved (nobody receives anything). This index refuses the second shop at the
-- moment of connecting (SQLSTATE 23505, the service answers 409 whatsapp_number_taken).
--
-- It counts the states that may still receive messages. A disabled or revoked account frees the number, so a shop that leaves can hand it on.
-- Only WhatsApp: other providers keep the rules they have.
create unique index integration_accounts_whatsapp_number_key
  on public.integration_accounts (external_account_id)
  where provider_key = 'whatsapp' and external_account_id is not null and status in ('pending', 'connected', 'error');
