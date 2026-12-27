-- Phase 191, migration 75: an export can be `cancelled` (cancelled in Shopify too). Forward-only. NOT run yet.
alter table public.shopify_order_exports drop constraint shopify_order_exports_status_check;
alter table public.shopify_order_exports add constraint shopify_order_exports_status_check
  check (status in ('pending', 'sending', 'created', 'failed', 'unknown', 'cancelled'));
alter table public.shopify_order_exports drop constraint shopify_order_exports_created_has_id;
alter table public.shopify_order_exports add constraint shopify_order_exports_created_has_id
  check ((status in ('created', 'cancelled')) = (shopify_order_id is not null));
