-- Phase 13, migration 10: catalog with runtime-defined attributes, plus the courier registry (docs/01 section 24).
-- Forward-only. Written without a database: NOT run against a real database yet.
--
-- Two scaling rules from the owner (phase 13 brief):
--   A. New business categories (clothing, phones, grocery, ... thousands of them) are DATA, never new tables or columns.
--      A category row says which attributes its products and variants carry (attribute definitions, validated at runtime);
--      the values live in jsonb on products and variants. How a variant is counted (piece, kg, litre) and whether single
--      units are tracked (serial numbers such as IMEI, batches) are plain columns, so grocery by weight and phones by
--      serial number need no schema change.
--   B. Couriers and last-mile providers are rows in a registry plus code adapters (backend/src/couriers). Adding a provider
--      later is one INSERT (data migration) plus one adapter file; no table changes. Shipment tables arrive with phases
--      39 and 40 (they need orders, phase 34 and 35) and use the same pattern (provider data in jsonb).
-- Stock is NOT here (phase 15). Prices are integer minor units of the SHOP currency, per ONE unit of unit_code
-- (for example 40000 minor per kg). Nothing is deleted: products and variants are archived.

-- ================================================================ 1. reference: units

create table public.catalog_units (
  code text primary key check (code ~ '^[a-z][a-z0-9_]{0,15}$'),
  kind text not null check (kind in ('count', 'weight', 'volume', 'length')),
  -- false: only whole quantities (pieces). true: 0.25 kg, 1.5 m are allowed.
  allows_fraction boolean not null,
  name text not null
);
insert into public.catalog_units (code, kind, allows_fraction, name) values
  ('piece', 'count', false, 'Piece'),
  ('pack', 'count', false, 'Pack'),
  ('dozen', 'count', false, 'Dozen'),
  ('kg', 'weight', true, 'Kilogram'),
  ('g', 'weight', true, 'Gram'),
  ('l', 'volume', true, 'Litre'),
  ('ml', 'volume', true, 'Millilitre'),
  ('m', 'length', true, 'Metre');

-- ================================================================ 2. reference: categories and attribute definitions

create table public.catalog_categories (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{1,62}$'),
  parent_key text references public.catalog_categories (key),
  -- Display names by language code. English is required (fallback for every language).
  labels jsonb not null check (jsonb_typeof(labels) = 'object' and labels ? 'en' and pg_column_size(labels) <= 2048),
  default_unit text not null default 'piece' references public.catalog_units (code),
  default_tracking text not null default 'none' check (default_tracking in ('none', 'serial', 'batch')),
  status text not null default 'active' check (status in ('active', 'disabled')),
  created_at timestamptz not null default now(),
  constraint catalog_categories_not_own_parent check (parent_key is distinct from key)
);
create index catalog_categories_parent on public.catalog_categories (parent_key);

create table public.catalog_attribute_defs (
  category_key text not null references public.catalog_categories (key) on delete cascade,
  key text not null check (key ~ '^[a-z][a-z0-9_]{0,40}$'),
  -- Where the value is stored: on the product (brand) or on the variant (size, colour, storage).
  level text not null check (level in ('product', 'variant')),
  value_type text not null check (value_type in ('text', 'integer', 'decimal', 'boolean', 'enum', 'date')),
  labels jsonb not null check (jsonb_typeof(labels) = 'object' and labels ? 'en' and pg_column_size(labels) <= 1024),
  -- Required only when the product is active (a draft may be incomplete).
  required boolean not null default false,
  -- min, max, max_length, decimals, options (for enum). Read by the runtime validator (shared/src/catalog/attributes.ts).
  constraints jsonb not null default '{}'::jsonb check (jsonb_typeof(constraints) = 'object' and pg_column_size(constraints) <= 2048),
  position integer not null default 0 check (position between 0 and 1000),
  status text not null default 'active' check (status in ('active', 'disabled')),
  primary key (category_key, key)
);

-- Seed categories. A new vertical is a new INSERT like these (later: a data migration or the admin panel), nothing else.
insert into public.catalog_categories (key, parent_key, labels, default_unit, default_tracking) values
  ('general', null, '{"en": "General", "ur": "عمومی"}', 'piece', 'none'),
  ('clothing', null, '{"en": "Clothing", "ur": "ملبوسات"}', 'piece', 'none'),
  ('mobile_phones', null, '{"en": "Mobile phones", "ur": "موبائل فون"}', 'piece', 'serial'),
  ('grocery', null, '{"en": "Grocery", "ur": "کریانہ"}', 'kg', 'none');

insert into public.catalog_attribute_defs (category_key, key, level, value_type, labels, required, constraints, position) values
  ('clothing', 'brand', 'product', 'text', '{"en": "Brand", "ur": "برانڈ"}', false, '{"max_length": 80}', 1),
  ('clothing', 'material', 'product', 'text', '{"en": "Material", "ur": "کپڑا"}', false, '{"max_length": 80}', 2),
  ('clothing', 'size', 'variant', 'enum', '{"en": "Size", "ur": "سائز"}', true, '{"options": ["XS", "S", "M", "L", "XL", "XXL"]}', 1),
  ('clothing', 'color', 'variant', 'text', '{"en": "Color", "ur": "رنگ"}', true, '{"max_length": 40}', 2),
  ('mobile_phones', 'brand', 'product', 'text', '{"en": "Brand", "ur": "برانڈ"}', true, '{"max_length": 60}', 1),
  ('mobile_phones', 'model', 'product', 'text', '{"en": "Model", "ur": "ماڈل"}', true, '{"max_length": 80}', 2),
  ('mobile_phones', 'storage_gb', 'variant', 'integer', '{"en": "Storage (GB)", "ur": "اسٹوریج (جی بی)"}', true, '{"min": 1, "max": 4096}', 1),
  ('mobile_phones', 'color', 'variant', 'text', '{"en": "Color", "ur": "رنگ"}', false, '{"max_length": 40}', 2),
  ('mobile_phones', 'condition', 'variant', 'enum', '{"en": "Condition", "ur": "حالت"}', true, '{"options": ["new", "used", "refurbished"]}', 3),
  ('grocery', 'brand', 'product', 'text', '{"en": "Brand", "ur": "برانڈ"}', false, '{"max_length": 80}', 1),
  ('grocery', 'origin', 'variant', 'text', '{"en": "Origin", "ur": "اصل ملک یا علاقہ"}', false, '{"max_length": 60}', 1),
  ('grocery', 'shelf_life_days', 'variant', 'integer', '{"en": "Shelf life (days)", "ur": "معیاد (دن)"}', false, '{"min": 1, "max": 3650}', 2);

-- ================================================================ 3. reference: courier registry (rule B)

create table public.couriers (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  name text not null,
  -- own_riders: the merchant's riders. manual: a courier the merchant books and tracks by hand.
  -- api: a provider with an API we call. webhook_only: a provider that only sends us status events.
  kind text not null check (kind in ('own_riders', 'manual', 'api', 'webhook_only')),
  -- Empty array means any country. Otherwise ISO country codes the provider serves.
  countries text[] not null default '{}',
  -- What the adapter can do (quote, create_shipment, cancel, track, webhook, proof_of_delivery, cod_collection, ...).
  -- Read by code; the set of keys is open, so a new capability needs no migration.
  capabilities jsonb not null default '{}'::jsonb check (jsonb_typeof(capabilities) = 'object' and pg_column_size(capabilities) <= 2048),
  -- Which code adapter handles it (backend/src/couriers registry). Null until one exists.
  adapter_key text check (adapter_key is null or adapter_key ~ '^[a-z][a-z0-9_]{1,40}$'),
  -- planned: known but not usable. available: switchable per shop. disabled: stopped by us. Only a row with an adapter may
  -- become available (checked below), and real provider rows are added only after their terms and countries are verified.
  status text not null default 'planned' check (status in ('planned', 'available', 'disabled')),
  created_at timestamptz not null default now(),
  constraint couriers_available_needs_adapter check (status <> 'available' or adapter_key is not null)
);
insert into public.couriers (key, name, kind, capabilities, adapter_key) values
  ('own_riders', 'Own riders', 'own_riders', '{"cod_collection": true, "proof_of_delivery": true}', null),
  ('manual_courier', 'Manual courier', 'manual', '{"track": false}', null);

-- ================================================================ 4. products

create table public.products (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  description text check (description is null or char_length(description) <= 2000),
  category_key text not null default 'general' references public.catalog_categories (key),
  -- Values of the product-level attributes of the category. Validated by the service against the definitions.
  attributes jsonb not null default '{}'::jsonb check (jsonb_typeof(attributes) = 'object' and pg_column_size(attributes) <= 8192),
  -- draft: only members see it. active: offered to customers. archived: kept for history, not offered.
  status text not null default 'active' check (status in ('draft', 'active', 'archived')),
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Lets variants point at (shop_id, id) so a variant can never belong to a product of another shop.
  constraint products_shop_id_id_key unique (shop_id, id)
);
create index products_shop_list on public.products (shop_id, status, created_at desc, id);
create index products_shop_category on public.products (shop_id, category_key);
create trigger products_updated_at before update on public.products
  for each row execute function private.set_updated_at();
create trigger products_human_only before insert or update on public.products
  for each row execute function private.require_human_actor();

-- ================================================================ 5. product_variants

create table public.product_variants (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  product_id uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  sku text check (sku is null or sku ~ '^[A-Za-z0-9._-]{1,64}$'),
  -- Price of ONE unit_code, in minor units of the shop currency. Greater than zero on purpose (no free items yet).
  price_minor bigint not null check (price_minor between 1 and 1000000000),
  -- How it is sold. Weight and volume allow fractions (quantity_step 0.25 kg); pieces do not (trigger below).
  unit_code text not null default 'piece' references public.catalog_units (code),
  quantity_step numeric(12, 4) not null default 1 check (quantity_step > 0 and quantity_step <= 1000000),
  min_quantity numeric(12, 4) not null default 1 check (min_quantity > 0 and min_quantity <= 1000000),
  -- none: counted only. serial: each unit has its own number (IMEI, serial). batch: units belong to batches or expiry dates.
  -- The per-unit rows (the numbers themselves) belong to inventory (phase 15); this column only says the variant needs them.
  tracking text not null default 'none' check (tracking in ('none', 'serial', 'batch')),
  -- Values of the variant-level attributes of the category (size, colour, storage, shelf life).
  attributes jsonb not null default '{}'::jsonb check (jsonb_typeof(attributes) = 'object' and pg_column_size(attributes) <= 4096),
  status text not null default 'active' check (status in ('active', 'archived')),
  position integer not null default 0 check (position between 0 and 1000),
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint product_variants_product_fk foreign key (shop_id, product_id)
    references public.products (shop_id, id) on delete cascade
);
create index product_variants_by_product on public.product_variants (shop_id, product_id, position, created_at);
-- A SKU is unique inside a shop, ignoring case. Archived variants keep their SKU (old orders refer to them).
create unique index product_variants_sku_unique on public.product_variants (shop_id, lower(sku)) where sku is not null;
create trigger product_variants_updated_at before update on public.product_variants
  for each row execute function private.set_updated_at();
create trigger product_variants_human_only before insert or update on public.product_variants
  for each row execute function private.require_human_actor();

-- A unit that does not allow fractions only takes whole quantities. Invoker rights: app_api reads catalog_units itself.
create function private.check_variant_quantity() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_fraction boolean;
begin
  select u.allows_fraction into v_fraction from public.catalog_units u where u.code = new.unit_code;
  if v_fraction is not true and (new.quantity_step <> trunc(new.quantity_step) or new.min_quantity <> trunc(new.min_quantity)) then
    raise exception 'unit % only allows whole quantities', new.unit_code using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger product_variants_quantity before insert or update on public.product_variants
  for each row execute function private.check_variant_quantity();

-- ================================================================ RLS and grants

alter table public.catalog_units enable row level security;
alter table public.catalog_categories enable row level security;
alter table public.catalog_attribute_defs enable row level security;
alter table public.couriers enable row level security;
alter table public.products enable row level security;
alter table public.product_variants enable row level security;
revoke all on public.catalog_units, public.catalog_categories, public.catalog_attribute_defs, public.couriers,
  public.products, public.product_variants from public, anon, authenticated, app_api, app_worker;

-- Reference data: the same for everyone who is signed in; nobody writes through the API (migrations or the admin panel later).
grant select on public.catalog_units, public.catalog_categories, public.catalog_attribute_defs, public.couriers
  to authenticated, app_api, app_worker;
create policy catalog_units_read on public.catalog_units for select to authenticated, app_api, app_worker using (true);
create policy catalog_categories_read on public.catalog_categories for select to authenticated, app_api, app_worker using (true);
create policy catalog_attribute_defs_read on public.catalog_attribute_defs for select to authenticated, app_api, app_worker using (true);
create policy couriers_read on public.couriers for select to authenticated, app_api, app_worker using (true);

-- Tenant data: no client (Supabase role) access, the API serves it. No DELETE for anyone. The job role reads.
grant select, insert on public.products to app_api;
grant update (name, description, category_key, attributes, status, updated_by) on public.products to app_api;
grant select on public.products to app_worker;
grant select, insert on public.product_variants to app_api;
grant update (name, sku, price_minor, unit_code, quantity_step, min_quantity, tracking, attributes, status, position, updated_by)
  on public.product_variants to app_api;
grant select on public.product_variants to app_worker;

create policy products_backend_all on public.products for all to app_api, app_worker
  using (shop_id = private.current_shop_id())
  with check (shop_id = private.current_shop_id());
create policy product_variants_backend_all on public.product_variants for all to app_api, app_worker
  using (shop_id = private.current_shop_id())
  with check (shop_id = private.current_shop_id());
