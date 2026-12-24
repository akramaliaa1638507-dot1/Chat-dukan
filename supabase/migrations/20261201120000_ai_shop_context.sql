-- Phase 33B-2: one narrow read for the SHOP CONTEXT of the merchant assistant (migration 34). Forward-only. Written without a database: NOT run yet.
-- The worker has no right on `public.shops` (only the API reads it, through the membership of the signed-in person). The context provider of a
-- merchant assistant run (docs/05 section 8.2) needs the profile of ONE shop: the shop of the transaction. This function answers for that shop and
-- for nothing else: it takes no argument, reads `private.current_shop_id()` (set by the job's transaction, never by a caller) and returns at most one row.
-- It gives the plain profile columns only: no slug, no creator, no catalog switch, no time stamps.
create function private.ai_shop_profile()
returns table (name text, business_country text, default_language text, default_currency text, timezone text, status text)
language sql stable security definer
set search_path = ''
as $$
  select s.name, s.business_country::text, s.default_language, s.default_currency::text, s.timezone, s.status
  from public.shops s
  where s.id = private.current_shop_id()
$$;
revoke all on function private.ai_shop_profile() from public;
grant execute on function private.ai_shop_profile() to app_worker;
