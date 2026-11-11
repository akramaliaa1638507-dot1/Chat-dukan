-- Phase 40A, migration 11: database-driven logistics foundation (owner decision, revision 4; docs/01 section 25).
-- Forward-only. Written without a database: NOT applied, NOT run.
--
-- Operational core = database rows + backend logistics services (backend/src/logistics) + one adapter per courier
-- (backend/src/couriers). AI is only a narrow exception agent, added later (phase 40B), never the owner of dispatch.
--
-- BUILT HERE (nothing here needs an order): provider settings, serviceability, rate cards (platform and shop's own),
-- shop courier settings, reliability, merchant delivery policy (limits and approvals), delivery quotes with expiry, and
-- append-only selection records (which provider was chosen, which were rejected and why).
--
-- NOT BUILT HERE, on purpose (they need the `orders` table, phases 34 and 35, and delivery states, phase 39):
-- delivery_jobs, booking_attempts (with the unique key that prevents a second live booking), tracking_events, delivery
-- status history, courier webhook events (these reuse the event inbox of phase 17) and retry records. Their migration
-- must carry a LATER timestamp than the orders migration. It will also add the foreign keys that point at them from
-- `delivery_quotes.used_by_job_id` and `courier_selections.delivery_job_id` (both plain uuid columns here).
--
-- Personal data: nothing in this migration stores a street address, a name or a phone number. Quotes and selections use
-- coarse place data only (country, city, area), which is all that price and ETA depend on. Full addresses live in the
-- delivery job (later), where the personal data map will list them.

-- ================================================================ 1. reference: provider behaviour

create table public.courier_provider_settings (
  courier_key text primary key references public.couriers (key) on delete cascade,
  request_timeout_ms integer not null default 10000 check (request_timeout_ms between 1000 and 60000),
  max_requests_per_minute integer not null default 60 check (max_requests_per_minute between 1 and 10000),
  max_retries integer not null default 2 check (max_retries between 0 and 5),
  quote_ttl_seconds integer not null default 600 check (quote_ttl_seconds between 30 and 3600),
  -- Can we send our own reference so a repeated booking is recognised by the provider?
  supports_idempotency_key boolean not null default false,
  -- Can we ask the provider "do you have a booking with our reference?" (needed to settle an uncertain outcome).
  supports_booking_lookup boolean not null default false,
  -- Provider status text to our shipment status (requested, assigned, picked_up, in_transit, delivered, failed,
  -- returned, cancelled). Read by the adapter; checked in code against the status list.
  status_map jsonb not null default '{}'::jsonb check (jsonb_typeof(status_map) = 'object' and pg_column_size(status_map) <= 4096),
  -- Starting trust (basis points) before real history exists. 8000 = 80 percent.
  default_reliability_bp integer not null default 8000 check (default_reliability_bp between 0 and 10000)
);
insert into public.courier_provider_settings (courier_key, supports_booking_lookup)
select key, false from public.couriers;

-- ================================================================ 2. reference: where a provider delivers

create table public.courier_serviceability (
  id uuid primary key default gen_random_uuid(),
  courier_key text not null references public.couriers (key) on delete cascade,
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  -- Lower case, normalised name. Null means the whole country.
  city text check (city is null or (city = lower(btrim(city)) and char_length(city) between 1 and 80)),
  service_level text not null default 'standard' check (service_level ~ '^[a-z][a-z0-9_]{1,24}$'),
  cod_supported boolean not null default false,
  max_weight_kg numeric(8, 2) check (max_weight_kg is null or max_weight_kg > 0),
  active boolean not null default true
);
create unique index courier_serviceability_key on public.courier_serviceability
  (courier_key, country_code, coalesce(city, ''), service_level);
create index courier_serviceability_lookup on public.courier_serviceability (country_code, city) where active;

-- ================================================================ 3. rate cards (platform defaults and the shop's own)

create table public.courier_rate_cards (
  id uuid primary key default gen_random_uuid(),
  courier_key text not null references public.couriers (key) on delete cascade,
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  service_level text not null default 'standard' check (service_level ~ '^[a-z][a-z0-9_]{1,24}$'),
  weight_from_kg numeric(8, 3) not null default 0 check (weight_from_kg >= 0),
  weight_to_kg numeric(8, 3),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  base_fee_minor bigint not null check (base_fee_minor between 0 and 1000000000),
  -- Added for every kg above weight_from_kg (rounded up to a whole kg by the backend).
  per_kg_fee_minor bigint not null default 0 check (per_kg_fee_minor between 0 and 1000000000),
  cod_fee_minor bigint not null default 0 check (cod_fee_minor between 0 and 1000000000),
  cod_fee_bp integer not null default 0 check (cod_fee_bp between 0 and 10000),
  eta_min_minutes integer not null check (eta_min_minutes > 0),
  eta_max_minutes integer not null,
  valid_from timestamptz not null default now(),
  valid_to timestamptz,
  active boolean not null default true,
  constraint courier_rate_cards_weight_order check (weight_to_kg is null or weight_to_kg > weight_from_kg),
  constraint courier_rate_cards_eta_order check (eta_max_minutes >= eta_min_minutes),
  constraint courier_rate_cards_valid_order check (valid_to is null or valid_to > valid_from)
);
create index courier_rate_cards_lookup on public.courier_rate_cards (courier_key, country_code, service_level, weight_from_kg) where active;

-- The merchant's own negotiated rates. Same shape, one more column. Wins over the platform card for the same courier.
create table public.shop_courier_rates (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  courier_key text not null references public.couriers (key),
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  service_level text not null default 'standard' check (service_level ~ '^[a-z][a-z0-9_]{1,24}$'),
  weight_from_kg numeric(8, 3) not null default 0 check (weight_from_kg >= 0),
  weight_to_kg numeric(8, 3),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  base_fee_minor bigint not null check (base_fee_minor between 0 and 1000000000),
  per_kg_fee_minor bigint not null default 0 check (per_kg_fee_minor between 0 and 1000000000),
  cod_fee_minor bigint not null default 0 check (cod_fee_minor between 0 and 1000000000),
  cod_fee_bp integer not null default 0 check (cod_fee_bp between 0 and 10000),
  eta_min_minutes integer not null check (eta_min_minutes > 0),
  eta_max_minutes integer not null,
  valid_from timestamptz not null default now(),
  valid_to timestamptz,
  active boolean not null default true,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shop_courier_rates_weight_order check (weight_to_kg is null or weight_to_kg > weight_from_kg),
  constraint shop_courier_rates_eta_order check (eta_max_minutes >= eta_min_minutes),
  constraint shop_courier_rates_valid_order check (valid_to is null or valid_to > valid_from)
);
create index shop_courier_rates_lookup on public.shop_courier_rates (shop_id, courier_key, country_code, service_level) where active;
create trigger shop_courier_rates_updated_at before update on public.shop_courier_rates
  for each row execute function private.set_updated_at();
create trigger shop_courier_rates_human_only before insert or update on public.shop_courier_rates
  for each row execute function private.require_human_actor();

-- ================================================================ 4. the shop's courier settings

create table public.shop_courier_settings (
  shop_id uuid not null references public.shops (id) on delete cascade,
  courier_key text not null references public.couriers (key),
  enabled boolean not null default false,
  -- Lower number is tried first when scores tie. 0 to 1000.
  priority integer not null default 100 check (priority between 0 and 1000),
  -- The connection (credentials are in private.integration_credentials, never here). Null for couriers without credentials.
  integration_account_id uuid,
  -- Non-secret settings such as a pickup area name. Never put a key or a token here.
  config jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object' and pg_column_size(config) <= 2048),
  connection_status text not null default 'not_connected' check (connection_status in ('not_connected', 'connected', 'error')),
  last_checked_at timestamptz,
  last_error_code text check (last_error_code is null or last_error_code ~ '^[a-z][a-z0-9_]{1,40}$'),
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (shop_id, courier_key),
  constraint shop_courier_settings_account_fk foreign key (shop_id, integration_account_id)
    references public.integration_accounts (shop_id, id)
);
create trigger shop_courier_settings_updated_at before update on public.shop_courier_settings
  for each row execute function private.set_updated_at();
-- Only a person changes the settings. The job role may still record a connection check (those columns are not listed).
create trigger shop_courier_settings_human_only before insert or update of enabled, priority, integration_account_id, config on public.shop_courier_settings
  for each row execute function private.require_human_actor();

-- A courier can be switched on for a shop only when we released it (status available, which needs a code adapter).
create function private.check_courier_enableable() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.enabled and not exists (select 1 from public.couriers c where c.key = new.courier_key and c.status = 'available') then
    raise exception 'courier % is not available yet', new.courier_key using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger shop_courier_settings_enableable before insert or update of enabled, courier_key on public.shop_courier_settings
  for each row execute function private.check_courier_enableable();

-- ================================================================ 5. reliability (computed by a job from real deliveries)

create table public.shop_courier_reliability (
  shop_id uuid not null references public.shops (id) on delete cascade,
  courier_key text not null references public.couriers (key),
  window_days integer not null check (window_days in (30, 90)),
  delivered_count integer not null default 0 check (delivered_count >= 0),
  failed_count integer not null default 0 check (failed_count >= 0),
  late_count integer not null default 0 check (late_count >= 0),
  avg_delivery_minutes integer check (avg_delivery_minutes is null or avg_delivery_minutes > 0),
  -- Share of deliveries on time, basis points. Null until there is history.
  on_time_bp integer check (on_time_bp is null or on_time_bp between 0 and 10000),
  updated_at timestamptz not null default now(),
  primary key (shop_id, courier_key, window_days)
);

-- ================================================================ 6. merchant delivery policy: limits and approvals

create table public.shop_delivery_policies (
  shop_id uuid primary key references public.shops (id) on delete cascade,
  -- How the backend scores candidates. The three weights add up to 100.
  weight_price integer not null default 50 check (weight_price between 0 and 100),
  weight_eta integer not null default 30 check (weight_eta between 0 and 100),
  weight_reliability integer not null default 20 check (weight_reliability between 0 and 100),
  preferred_courier_key text references public.couriers (key),
  -- Hard limits. Null means no limit of that kind.
  max_delivery_fee_minor bigint check (max_delivery_fee_minor is null or max_delivery_fee_minor > 0),
  max_fee_bp_of_order integer check (max_fee_bp_of_order is null or max_fee_bp_of_order between 1 and 10000),
  daily_spend_limit_minor bigint check (daily_spend_limit_minor is null or daily_spend_limit_minor > 0),
  -- A fee above this needs a person's approval before booking. Null means no approval rule.
  approval_above_fee_minor bigint check (approval_above_fee_minor is null or approval_above_fee_minor > 0),
  -- Off by default: a person confirms each dispatch until the merchant turns this on.
  auto_dispatch boolean not null default false,
  allow_alternative_provider boolean not null default true,
  max_booking_attempts integer not null default 2 check (max_booking_attempts between 1 and 5),
  cod_allowed boolean not null default true,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shop_delivery_policies_weights_sum check (weight_price + weight_eta + weight_reliability = 100)
);
create trigger shop_delivery_policies_updated_at before update on public.shop_delivery_policies
  for each row execute function private.set_updated_at();
create trigger shop_delivery_policies_human_only before insert or update on public.shop_delivery_policies
  for each row execute function private.require_human_actor();

-- ================================================================ 7. delivery quotes (expire, are used once)

create table public.delivery_quotes (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  courier_key text not null references public.couriers (key),
  -- sha256 (hex) of the normalised coarse request: country, city, area, weight band, cash on delivery flag, service level.
  -- No street, name or phone goes into the request or the hash.
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  request jsonb not null check (jsonb_typeof(request) = 'object' and pg_column_size(request) <= 2048),
  fee_minor bigint not null check (fee_minor between 0 and 1000000000),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  eta_min_minutes integer not null check (eta_min_minutes > 0),
  eta_max_minutes integer not null,
  source text not null check (source in ('rate_card', 'shop_rate', 'provider_api')),
  provider_quote_ref text check (provider_quote_ref is null or char_length(provider_quote_ref) <= 200),
  expires_at timestamptz not null,
  status text not null default 'valid' check (status in ('valid', 'used', 'expired', 'superseded')),
  -- Set when a booking uses the quote. The foreign key to delivery_jobs comes with that table (after orders).
  used_by_job_id uuid,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  constraint delivery_quotes_eta_order check (eta_max_minutes >= eta_min_minutes),
  constraint delivery_quotes_used_has_job check ((status = 'used') = (used_by_job_id is not null)),
  constraint delivery_quotes_shop_id_key unique (shop_id, id)
);
-- At most one valid quote per shop, courier and request: a fresh quote supersedes the old one in the same transaction.
create unique index delivery_quotes_one_valid on public.delivery_quotes (shop_id, courier_key, fingerprint) where status = 'valid';
create index delivery_quotes_expiry on public.delivery_quotes (expires_at) where status = 'valid';
create index delivery_quotes_recent on public.delivery_quotes (shop_id, fingerprint, created_at desc);

-- ================================================================ 8. selection records (append only)

create table public.courier_selections (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  -- One entry per provider looked at: score parts, fee, eta, and the reason a provider was rejected. No personal data.
  candidates jsonb not null check (jsonb_typeof(candidates) = 'array' and pg_column_size(candidates) <= 8192),
  chosen_courier_key text references public.couriers (key),
  chosen_quote_id uuid,
  reason text not null check (reason in ('best_score', 'preferred_courier', 'only_option', 'alternative_after_failure', 'policy_blocked', 'none_serviceable', 'manual')),
  -- The policy as it was when the choice was made, so the decision can be explained later.
  policy_snapshot jsonb not null check (jsonb_typeof(policy_snapshot) = 'object' and pg_column_size(policy_snapshot) <= 2048),
  -- When this choice replaces an earlier one that failed.
  previous_selection_id uuid,
  -- The foreign key to delivery_jobs comes with that table (after orders).
  delivery_job_id uuid,
  created_by_type text not null check (created_by_type in ('user', 'ai', 'system')),
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint courier_selections_shop_id_key unique (shop_id, id),
  constraint courier_selections_quote_fk foreign key (shop_id, chosen_quote_id) references public.delivery_quotes (shop_id, id),
  constraint courier_selections_previous_fk foreign key (shop_id, previous_selection_id) references public.courier_selections (shop_id, id),
  constraint courier_selections_chosen_has_quote check (chosen_courier_key is null or chosen_quote_id is not null)
);
create index courier_selections_recent on public.courier_selections (shop_id, fingerprint, created_at desc);

-- ================================================================ RLS and grants

alter table public.courier_provider_settings enable row level security;
alter table public.courier_serviceability enable row level security;
alter table public.courier_rate_cards enable row level security;
alter table public.shop_courier_rates enable row level security;
alter table public.shop_courier_settings enable row level security;
alter table public.shop_courier_reliability enable row level security;
alter table public.shop_delivery_policies enable row level security;
alter table public.delivery_quotes enable row level security;
alter table public.courier_selections enable row level security;
revoke all on public.courier_provider_settings, public.courier_serviceability, public.courier_rate_cards,
  public.shop_courier_rates, public.shop_courier_settings, public.shop_courier_reliability,
  public.shop_delivery_policies, public.delivery_quotes, public.courier_selections
  from public, anon, authenticated, app_api, app_worker;

-- Reference data: readable by everyone who is signed in; written only by migrations or the admin panel later.
grant select on public.courier_provider_settings, public.courier_serviceability, public.courier_rate_cards
  to authenticated, app_api, app_worker;
create policy courier_provider_settings_read on public.courier_provider_settings for select to authenticated, app_api, app_worker using (true);
create policy courier_serviceability_read on public.courier_serviceability for select to authenticated, app_api, app_worker using (true);
create policy courier_rate_cards_read on public.courier_rate_cards for select to authenticated, app_api, app_worker using (true);

-- Shop data: no Supabase client access; the API serves it. Nothing is ever deleted by a backend role.
grant select, insert on public.shop_courier_rates to app_api;
grant update (courier_key, country_code, service_level, weight_from_kg, weight_to_kg, currency, base_fee_minor, per_kg_fee_minor, cod_fee_minor, cod_fee_bp,
  eta_min_minutes, eta_max_minutes, valid_from, valid_to, active, updated_by) on public.shop_courier_rates to app_api;
grant select on public.shop_courier_rates to app_worker;

grant select, insert on public.shop_courier_settings to app_api;
grant update (enabled, priority, integration_account_id, config, updated_by) on public.shop_courier_settings to app_api;
-- The job role records the result of a connection check (status only, never a secret).
grant select on public.shop_courier_settings to app_worker;
grant update (connection_status, last_checked_at, last_error_code) on public.shop_courier_settings to app_worker;
grant update (connection_status, last_checked_at, last_error_code) on public.shop_courier_settings to app_api;

grant select on public.shop_courier_reliability to app_api;
grant select, insert, update on public.shop_courier_reliability to app_worker;

grant select, insert on public.shop_delivery_policies to app_api;
grant update (weight_price, weight_eta, weight_reliability, preferred_courier_key, max_delivery_fee_minor, max_fee_bp_of_order, daily_spend_limit_minor,
  approval_above_fee_minor, auto_dispatch, allow_alternative_provider, max_booking_attempts, cod_allowed, updated_by) on public.shop_delivery_policies to app_api;
grant select on public.shop_delivery_policies to app_worker;

grant select, insert on public.delivery_quotes to app_api;
grant update (status, used_by_job_id, used_at) on public.delivery_quotes to app_api;
-- The job role also compares couriers (a retry or an alternative after a failed booking runs in a worker), so it may insert.
grant select, insert on public.delivery_quotes to app_worker;
grant update (status, used_by_job_id, used_at) on public.delivery_quotes to app_worker;

-- Append only: select and insert, no update, no delete, for every backend role (the API and the job role both record choices).
grant select, insert on public.courier_selections to app_api;
grant select, insert on public.courier_selections to app_worker;

create policy shop_courier_rates_backend_all on public.shop_courier_rates for all to app_api, app_worker
  using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());
create policy shop_courier_settings_backend_all on public.shop_courier_settings for all to app_api, app_worker
  using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());
create policy shop_courier_reliability_backend_all on public.shop_courier_reliability for all to app_api, app_worker
  using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());
create policy shop_delivery_policies_backend_all on public.shop_delivery_policies for all to app_api, app_worker
  using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());
create policy delivery_quotes_backend_all on public.delivery_quotes for all to app_api, app_worker
  using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());
create policy courier_selections_backend_all on public.courier_selections for all to app_api, app_worker
  using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());

-- ================================================================ rollback and recovery (documented, not scripted)
-- Safe to undo before any data exists: drop the nine tables and the function private.check_courier_enableable in the
-- reverse order of creation (courier_selections, delivery_quotes, shop_delivery_policies, shop_courier_reliability,
-- shop_courier_settings, shop_courier_rates, courier_rate_cards, courier_serviceability, courier_provider_settings).
-- After merchants have saved settings, policies or quotes a drop would lose their data: take a dump of those tables first,
-- and prefer a forward migration that fixes the problem. Selection records are an audit trail and must not be dropped
-- once a real booking refers to them. No existing table is changed by this migration.
