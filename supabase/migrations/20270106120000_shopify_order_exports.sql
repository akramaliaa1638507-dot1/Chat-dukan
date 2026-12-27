-- Phase 189, migration 74: which ChatDukan order was (or is being) created in Shopify. Forward-only. NOT run yet.
-- One row per order, so an order is never created twice. `unknown`: the call ended without an answer; a person or a lookup decides.
create table public.shopify_order_exports (
  shop_id uuid not null references public.shops (id) on delete cascade,
  order_id uuid not null,
  integration_account_id uuid not null,
  status text not null default 'pending' check (status in ('pending', 'sending', 'created', 'failed', 'unknown')),
  shopify_order_id text check (shopify_order_id is null or shopify_order_id ~ '^[0-9]{1,30}$'),
  error_code text check (error_code is null or error_code ~ '^[a-z_]{1,60}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (shop_id, order_id),
  constraint shopify_order_exports_order_fk foreign key (shop_id, order_id) references public.orders (shop_id, id) on delete cascade,
  constraint shopify_order_exports_account_fk foreign key (shop_id, integration_account_id) references public.integration_accounts (shop_id, id) on delete cascade,
  constraint shopify_order_exports_created_has_id check ((status = 'created') = (shopify_order_id is not null))
);
create trigger shopify_order_exports_updated_at before update on public.shopify_order_exports
  for each row execute function private.set_updated_at();

alter table public.shopify_order_exports enable row level security;
revoke all on public.shopify_order_exports from public, anon, authenticated, app_api, app_worker;
grant select on public.shopify_order_exports to app_api, app_worker;
grant insert on public.shopify_order_exports to app_worker;
grant update (status, shopify_order_id, error_code) on public.shopify_order_exports to app_worker;

create policy shopify_order_exports_api_read on public.shopify_order_exports for select to app_api using (shop_id = private.current_shop_id());
create policy shopify_order_exports_worker_read on public.shopify_order_exports for select to app_worker using (shop_id = private.current_shop_id());
create policy shopify_order_exports_worker_insert on public.shopify_order_exports for insert to app_worker with check (shop_id = private.current_shop_id());
create policy shopify_order_exports_worker_update on public.shopify_order_exports for update to app_worker using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());
