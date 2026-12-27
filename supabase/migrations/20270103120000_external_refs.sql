-- Phase 184 (old 41 part 2), migration 71: EXTERNAL REFERENCES for a connected store. Forward-only. NOT run yet.
-- Which of our products and variants is which in the store, and the store's own time of the copy last applied (rules.ts isStale).
-- One row with variant_id null is the product; a row with a variant_id is that variant. Real columns instead of the
-- entity_type and entity_id of docs/01, so the database can refuse an id of another shop or a variant of another product.
alter table public.product_variants add constraint product_variants_shop_product_id_key unique (shop_id, product_id, id);

create table public.external_refs (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  integration_account_id uuid not null,
  product_id uuid not null,
  variant_id uuid,
  external_id text not null check (char_length(external_id) between 1 and 200),
  external_updated_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint external_refs_account_fk foreign key (shop_id, integration_account_id) references public.integration_accounts (shop_id, id) on delete cascade,
  constraint external_refs_product_fk foreign key (shop_id, product_id) references public.products (shop_id, id) on delete cascade,
  constraint external_refs_variant_fk foreign key (shop_id, product_id, variant_id) references public.product_variants (shop_id, product_id, id) on delete cascade
);
-- Product ids and variant ids of a provider are separate number spaces.
create unique index external_refs_product_external on public.external_refs (integration_account_id, external_id) where variant_id is null;
create unique index external_refs_variant_external on public.external_refs (integration_account_id, external_id) where variant_id is not null;
create unique index external_refs_product_once on public.external_refs (integration_account_id, product_id) where variant_id is null;
create unique index external_refs_variant_once on public.external_refs (integration_account_id, variant_id) where variant_id is not null;

create trigger external_refs_updated_at before update on public.external_refs
  for each row execute function private.set_updated_at();

alter table public.external_refs enable row level security;
revoke all on public.external_refs from public, anon, authenticated, app_api, app_worker;
grant select on public.external_refs to app_api, app_worker;
grant insert on public.external_refs to app_worker;
grant update (external_updated_at) on public.external_refs to app_worker;

create policy external_refs_api_read on public.external_refs for select to app_api using (shop_id = private.current_shop_id());
create policy external_refs_worker_read on public.external_refs for select to app_worker using (shop_id = private.current_shop_id());
create policy external_refs_worker_insert on public.external_refs for insert to app_worker with check (shop_id = private.current_shop_id());
create policy external_refs_worker_update on public.external_refs for update to app_worker using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());

-- One Shopify store belongs to one shop (a webhook finds its shop from the domain), and one shop has one live store
-- (two sources of truth cannot both win). A `pending` row reserves nothing, so nobody can block a store they do not own.
create unique index integration_accounts_shopify_store_key
  on public.integration_accounts (external_account_id)
  where provider_key = 'shopify' and external_account_id is not null and status in ('connected', 'error');
create unique index integration_accounts_one_shopify_per_shop
  on public.integration_accounts (shop_id)
  where provider_key = 'shopify' and status in ('connected', 'error');
