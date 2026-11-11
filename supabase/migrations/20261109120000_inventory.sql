-- Phase 15, migration 13: inventory, atomic reservations, append-only movement ledger (docs/01 sections 7 and 27).
-- Forward-only. Written without a database: NOT applied, NOT run (owner testing policy).
--
-- Rules this migration enforces in the database itself (the service code relies on them, it does not replace them):
--  1. Stock can never go below zero and can never be reserved beyond what is on hand (CHECK constraints). Overselling is
--     refused by the database even if a bug in the code asks for it.
--  2. Every change of a level has a ledger row (inventory_movements) written in the SAME transaction. The ledger is append
--     only and carries an idempotency key: a repeated change with the same key can never be applied twice.
--  3. A reservation leaves `active` only once (the service updates it with `where status = 'active'` and moves the level only
--     when that update touched a row). Release, expiry and sale therefore each happen exactly once.
--  4. Quantities are numeric(14,4): grocery by weight (0.25 kg) works. A unit that does not allow fractions only takes
--     whole quantities (trigger below, same rule as the variant itself in migration 10).
--
-- A variant WITHOUT a level row has no stock: it cannot be reserved. The level row is created by the first adjustment.
-- Serial and batch tracking (IMEI, expiry): NOT built here (brief item 103 stays open, see CHANGES-phase-15.md).
-- Orders do not exist yet (phases 34, 35): `order_id` is a plain uuid here, the orders migration adds the foreign key.

-- Variants get a (shop_id, id) key so that stock rows can point at a variant of the SAME shop only.
alter table public.product_variants add constraint product_variants_shop_id_id_key unique (shop_id, id);

-- ================================================================ 1. inventory_levels (one row per variant)

create table public.inventory_levels (
  shop_id uuid not null,
  variant_id uuid not null,
  on_hand numeric(14, 4) not null default 0 check (on_hand >= 0 and on_hand <= 1000000000),
  reserved numeric(14, 4) not null default 0 check (reserved >= 0),
  -- Read in one step on every chat message (docs/01 section 7: availability must be O(1)).
  available numeric(14, 4) generated always as (on_hand - reserved) stored,
  -- Goes up on every change (trigger). Lets a screen notice that someone else changed the stock.
  version bigint not null default 1,
  updated_at timestamptz not null default now(),
  primary key (shop_id, variant_id),
  constraint inventory_levels_variant_fk foreign key (shop_id, variant_id)
    references public.product_variants (shop_id, id) on delete cascade,
  constraint inventory_levels_reserved_within_on_hand check (reserved <= on_hand)
);
create index inventory_levels_by_shop on public.inventory_levels (shop_id, updated_at desc);

create function private.touch_inventory_level() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.version := old.version + 1;
  new.updated_at := now();
  return new;
end
$$;
create trigger inventory_levels_touch before update on public.inventory_levels
  for each row execute function private.touch_inventory_level();

-- ================================================================ 2. stock_reservations

create table public.stock_reservations (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  variant_id uuid not null,
  -- The order that holds the stock. No foreign key yet (the orders table comes in phases 34 and 35).
  order_id uuid not null,
  quantity numeric(14, 4) not null check (quantity > 0 and quantity <= 1000000),
  -- active: holding stock. committed: sold (on_hand reduced). released: given back (cancel). expired: given back by the timer.
  status text not null default 'active' check (status in ('active', 'committed', 'released', 'expired')),
  -- Null means no timer (for example a paid order that waits for dispatch).
  expires_at timestamptz,
  release_reason text check (release_reason is null or char_length(release_reason) <= 100),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint stock_reservations_shop_id_id_key unique (shop_id, id),
  constraint stock_reservations_variant_fk foreign key (shop_id, variant_id)
    references public.product_variants (shop_id, id) on delete cascade,
  constraint stock_reservations_finished_matches_status check ((status = 'active') = (finished_at is null))
);
-- One live hold per order and variant. A second request for the same pair is the retry of the first.
create unique index stock_reservations_one_active on public.stock_reservations (shop_id, order_id, variant_id) where status = 'active';
-- The expiry job reads only live holds that have a timer.
create index stock_reservations_due on public.stock_reservations (shop_id, expires_at) where status = 'active' and expires_at is not null;
create index stock_reservations_by_order on public.stock_reservations (shop_id, order_id);

-- ================================================================ 3. inventory_movements (append only ledger)

create table public.inventory_movements (
  id bigint generated always as identity primary key,
  shop_id uuid not null,
  variant_id uuid not null,
  reason text not null check (reason in ('reserve', 'release', 'expire', 'sale', 'restock', 'adjustment', 'cancel_restore', 'external_sync')),
  delta_on_hand numeric(14, 4) not null default 0,
  delta_reserved numeric(14, 4) not null default 0,
  -- The level right after this movement. Lets a reader (and the nightly check) see the ledger without adding it all up.
  on_hand_after numeric(14, 4) not null check (on_hand_after >= 0),
  reserved_after numeric(14, 4) not null check (reserved_after >= 0),
  order_id uuid,
  reservation_id uuid,
  source text not null check (source in ('user', 'system', 'ai', 'external')),
  actor_id uuid,
  note text check (note is null or char_length(note) <= 200),
  -- Chosen by the caller: "reserve:{reservation}", "sale:{reservation}", "adjust:{uuid from the screen}".
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 200),
  created_at timestamptz not null default now(),
  constraint inventory_movements_idempotency unique (shop_id, idempotency_key),
  constraint inventory_movements_something_changed check (delta_on_hand <> 0 or delta_reserved <> 0),
  constraint inventory_movements_variant_fk foreign key (shop_id, variant_id)
    references public.product_variants (shop_id, id) on delete cascade,
  constraint inventory_movements_reservation_fk foreign key (shop_id, reservation_id)
    references public.stock_reservations (shop_id, id) on delete cascade
);
create index inventory_movements_by_variant on public.inventory_movements (shop_id, variant_id, created_at desc, id desc);

-- ================================================================ 4. whole quantities for units that do not allow fractions

create function private.check_whole_stock() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_fraction boolean;
  v_qty numeric[];
begin
  select u.allows_fraction into v_fraction
    from public.product_variants v join public.catalog_units u on u.code = v.unit_code
   where v.shop_id = new.shop_id and v.id = new.variant_id;
  if v_fraction is not true then
    if tg_table_name = 'inventory_levels' then
      v_qty := array[new.on_hand, new.reserved];
    elsif tg_table_name = 'stock_reservations' then
      v_qty := array[new.quantity];
    else
      v_qty := array[new.delta_on_hand, new.delta_reserved];
    end if;
    if exists (select 1 from unnest(v_qty) as q where q <> trunc(q)) then
      raise exception 'this variant is sold in a unit that only allows whole quantities' using errcode = '23514';
    end if;
  end if;
  return new;
end
$$;
create trigger inventory_levels_whole before insert or update on public.inventory_levels
  for each row execute function private.check_whole_stock();
create trigger stock_reservations_whole before insert on public.stock_reservations
  for each row execute function private.check_whole_stock();
create trigger inventory_movements_whole before insert on public.inventory_movements
  for each row execute function private.check_whole_stock();

-- ================================================================ 5. RLS and grants (shop scoped, API and worker only)

alter table public.inventory_levels enable row level security;
alter table public.stock_reservations enable row level security;
alter table public.inventory_movements enable row level security;
revoke all on public.inventory_levels, public.stock_reservations, public.inventory_movements from public, anon, authenticated, app_api, app_worker;

-- Levels: created and changed through on_hand and reserved only (version and time come from the trigger). Never deleted here.
grant select, insert on public.inventory_levels to app_api, app_worker;
grant update (on_hand, reserved) on public.inventory_levels to app_api, app_worker;
-- Reservations: created, then moved out of `active` once. Quantity, order and variant never change.
grant select, insert on public.stock_reservations to app_api, app_worker;
grant update (status, release_reason, finished_at) on public.stock_reservations to app_api, app_worker;
-- The ledger: written once, never changed, never deleted.
grant select, insert on public.inventory_movements to app_api, app_worker;
grant usage on sequence public.inventory_movements_id_seq to app_api, app_worker;

create policy inventory_levels_backend_all on public.inventory_levels for all to app_api, app_worker
  using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());
create policy stock_reservations_backend_all on public.stock_reservations for all to app_api, app_worker
  using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());
create policy inventory_movements_backend_all on public.inventory_movements for all to app_api, app_worker
  using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());

-- Rollback and recovery (documented, not scripted): drop the three tables, the three triggers' functions and the unique
-- constraint on product_variants. Safe only before any order uses stock. After that, stock history is business history:
-- take a backup first and never drop `inventory_movements` on its own (levels would no longer be explainable).
