-- Phase 234, migration 89: the billing webhook route runs in the API (app_api), which verifies the provider's signature first. Forward-only. NOT run yet.
grant execute on function private.apply_billing_event(text, text, timestamptz, uuid, text, text, text, timestamptz, timestamptz, timestamptz) to app_api;
