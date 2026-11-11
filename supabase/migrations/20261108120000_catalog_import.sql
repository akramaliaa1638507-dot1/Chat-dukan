-- Phase 14, migration 12: bulk product import (CSV and Excel), docs/01 section 26.
-- Forward-only. Written without a database: NOT applied, NOT run (owner testing policy).
--
-- The file is read in the browser and sent to the API as JSON rows in batches (at most 500 rows). The API creates the
-- products of a batch in ONE transaction and writes one record here in the same transaction. That record is the
-- idempotency key of the batch: sending the same (import_id, batch_no) again returns the stored result and creates
-- nothing, so a lost answer or a double click can never import a product twice. Rows are never stored, only counts and
-- a capped list of problems; problem messages never repeat cell values.
-- Append only: the record is written once, when the batch is finished. No update, no delete.

create table public.catalog_import_batches (
  shop_id uuid not null references public.shops (id) on delete cascade,
  -- Chosen by the browser, one per import run (a file). All batches of the run share it.
  import_id uuid not null,
  batch_no integer not null check (batch_no between 1 and 1000),
  source text not null check (source in ('csv', 'xlsx')),
  -- Display only. Not trusted, not used for anything but showing history.
  file_name text check (file_name is null or char_length(file_name) <= 200),
  category_key text not null references public.catalog_categories (key),
  product_status text not null check (product_status in ('draft', 'active')),
  rows_received integer not null check (rows_received between 1 and 500),
  products_created integer not null default 0 check (products_created >= 0),
  variants_created integer not null default 0 check (variants_created >= 0),
  products_rejected integer not null default 0 check (products_rejected >= 0),
  rows_rejected integer not null default 0 check (rows_rejected >= 0),
  -- First problems only: [{ "row": 7, "column": "price", "code": "invalid_price", "message": "..." }]
  errors jsonb not null default '[]'::jsonb check (jsonb_typeof(errors) = 'array' and pg_column_size(errors) <= 16384),
  errors_truncated boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  primary key (shop_id, import_id, batch_no)
);
create index catalog_import_batches_recent on public.catalog_import_batches (shop_id, created_at desc);

create trigger catalog_import_batches_human_only before insert on public.catalog_import_batches
  for each row execute function private.require_human_actor();

alter table public.catalog_import_batches enable row level security;
revoke all on public.catalog_import_batches from public, anon, authenticated, app_api, app_worker;
grant select, insert on public.catalog_import_batches to app_api;
grant select on public.catalog_import_batches to app_worker;
create policy catalog_import_batches_backend_all on public.catalog_import_batches for all to app_api, app_worker
  using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());

-- Rollback and recovery (documented, not scripted): drop the table. Safe at any time for the product data (products
-- created by an import stay, they do not point at this table). Dropping loses only the import history and the
-- protection against re-sending an old batch, so do it only when no import is running.
