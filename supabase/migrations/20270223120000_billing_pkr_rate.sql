-- Phase 296: the PKR amount of a plan is suggested from its US dollar price. The rate is the one staff enter on the AI set-up page.
create function private.billing_pkr_per_usd_micro() returns bigint
language sql stable security definer set search_path = ''
as $$ select per_usd_micro from private.ai_fx_rates where currency = 'PKR' $$;

revoke all on function private.billing_pkr_per_usd_micro() from public;
grant execute on function private.billing_pkr_per_usd_micro() to app_api;
