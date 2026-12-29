-- Phase 259, migration 105: the server asks a shop's country to read a country feature flag. Forward-only.
create function private.shop_country(p_shop_id uuid)
returns text language sql security definer stable
set search_path = ''
as $$
  select s.business_country::text from public.shops s where s.id = p_shop_id
$$;
revoke all on function private.shop_country(uuid) from public;
grant execute on function private.shop_country(uuid) to app_api, app_worker;
