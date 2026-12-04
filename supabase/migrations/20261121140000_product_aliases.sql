-- Phase 27-1: the shop glossary for product matching (migration 29). docs/01 section on product_aliases, docs/02 section 14 stage 3.
-- Forward-only. Written without a database: NOT run against a real database yet.
--
-- What this adds: `product_aliases`, the words customers use for a product or a variant (Roman Urdu, Urdu script, nicknames, local terms),
-- written by a person of the shop. Matching reads them (modules/ai/matching). Nothing here changes a price or a stock number.
-- What this does NOT add: routes or screens to edit aliases, learned aliases written by an agent (later: a person approves them),
-- a trigram index (matching scores in code over the shop's active catalog; pg_trgm becomes the next step if catalogs outgrow that).
-- Rules: same tenant pattern as products (row security by current shop, no client access, no DELETE: an alias is archived).
--        Only a person can write (human actor trigger), like every catalog table.

-- A variant can be named by (shop, product, variant) so an alias can never point at a variant of another product or shop.
create unique index product_variants_shop_product_id_key on public.product_variants (shop_id, product_id, id);

create table public.product_aliases (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  product_id uuid not null,
  -- Null: the alias names the whole product (every variant). Set: only this variant.
  variant_id uuid,
  alias text not null check (char_length(btrim(alias)) between 1 and 120),
  language_code text not null default 'und' check (language_code ~ '^[a-z]{2,8}$'),
  -- merchant: written by a person of the shop. learned: proposed from real chats and approved by a person (later phase).
  source text not null default 'merchant' check (source in ('merchant', 'learned')),
  status text not null default 'active' check (status in ('active', 'archived')),
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint product_aliases_product_fk foreign key (shop_id, product_id)
    references public.products (shop_id, id) on delete cascade,
  constraint product_aliases_variant_fk foreign key (shop_id, product_id, variant_id)
    references public.product_variants (shop_id, product_id, id) on delete cascade
);
-- The same words for the same target are stored once (ignoring case), archived rows included.
create unique index product_aliases_unique on public.product_aliases
  (shop_id, lower(alias), product_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index product_aliases_by_shop on public.product_aliases (shop_id, status, product_id);
create trigger product_aliases_updated_at before update on public.product_aliases
  for each row execute function private.set_updated_at();
create trigger product_aliases_human_only before insert or update on public.product_aliases
  for each row execute function private.require_human_actor();

alter table public.product_aliases enable row level security;
revoke all on public.product_aliases from public, anon, authenticated;
grant select, insert on public.product_aliases to app_api;
grant update (alias, language_code, status, updated_by) on public.product_aliases to app_api;
grant select on public.product_aliases to app_worker;
create policy product_aliases_backend_all on public.product_aliases for all to app_api, app_worker
  using (shop_id = private.current_shop_id())
  with check (shop_id = private.current_shop_id());
