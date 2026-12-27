-- Phase 186 part 2, migration 73: the nightly Shopify run. Forward-only. NOT run yet.
-- 1. Removes the store links of connections ended more than 20 days ago (Shopify's shop/redact must be done within 30 days).
--    The products stay: they are the merchant's own catalog.
-- 2. Returns one page of connected stores, so the worker can queue a fresh read for each.
create function private.shopify_reconcile_page(p_after uuid, p_limit integer)
returns table (shop_id uuid, account_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_after is null then
    delete from public.external_refs r using public.integration_accounts a
     where r.integration_account_id = a.id and a.provider_key = 'shopify' and a.status = 'revoked'
       and a.updated_at < now() - interval '20 days';
  end if;
  return query
    select a.shop_id, a.id from public.integration_accounts a
     where a.provider_key = 'shopify' and a.status = 'connected' and (p_after is null or a.id > p_after)
     order by a.id limit least(greatest(p_limit, 1), 500);
end
$$;
revoke all on function private.shopify_reconcile_page(uuid, integer) from public;
grant execute on function private.shopify_reconcile_page(uuid, integer) to app_worker;
