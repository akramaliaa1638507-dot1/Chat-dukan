-- Phase 201, migration 78: the worker may read a shop's time zone (dates in the order sheet), and a list of connected
-- Google Sheets accounts for the hourly write. Forward-only. NOT run yet.
grant select (timezone) on public.shops to app_worker;

create function private.google_sheets_sync_page(p_after uuid, p_limit integer)
returns table (shop_id uuid, account_id uuid)
language sql stable
security definer
set search_path = ''
as $$
  select a.shop_id, a.id from public.integration_accounts a
   where a.provider_key = 'google_sheets' and a.status = 'connected' and (p_after is null or a.id > p_after)
   order by a.id limit least(greatest(p_limit, 1), 500)
$$;
revoke all on function private.google_sheets_sync_page(uuid, integer) from public;
grant execute on function private.google_sheets_sync_page(uuid, integer) to app_worker;
