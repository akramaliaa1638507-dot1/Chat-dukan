-- Phase 194, migration 76: one live WooCommerce store per shop and one shop per store, and only ONE live commerce store
-- (Shopify or WooCommerce) per shop, because the store owns the catalog and stock. Forward-only. NOT run yet.
create unique index integration_accounts_woocommerce_store_key
  on public.integration_accounts (external_account_id)
  where provider_key = 'woocommerce' and external_account_id is not null and status in ('connected', 'error');
create unique index integration_accounts_one_commerce_store_per_shop
  on public.integration_accounts (shop_id)
  where provider_key in ('shopify', 'woocommerce') and status in ('connected', 'error');
