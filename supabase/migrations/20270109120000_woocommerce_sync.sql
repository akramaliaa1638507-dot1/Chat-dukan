-- Phase 195, migration 77: the sync write path of migration 72 also serves a connected WooCommerce store, and a list of
-- connected stores for the hourly refresh. Forward-only. NOT run yet.
create or replace function private.sync_account_id() returns uuid
language sql stable
set search_path = ''
as $$
  select a.id from public.integration_accounts a
  where private.current_actor_type() = 'system'
    and a.id::text = current_setting('app.sync_account', true)
    and a.shop_id = private.current_shop_id()
    and a.provider_key in ('shopify', 'woocommerce') and a.status = 'connected'
$$;

create function private.woocommerce_sync_page(p_after uuid, p_limit integer)
returns table (shop_id uuid, account_id uuid)
language sql stable
security definer
set search_path = ''
as $$
  select a.shop_id, a.id from public.integration_accounts a
   where a.provider_key = 'woocommerce' and a.status = 'connected' and (p_after is null or a.id > p_after)
   order by a.id limit least(greatest(p_limit, 1), 500)
$$;
revoke all on function private.woocommerce_sync_page(uuid, integer) from public;
grant execute on function private.woocommerce_sync_page(uuid, integer) to app_worker;
