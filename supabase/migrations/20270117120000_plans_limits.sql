-- Phase 227, migration 85: plans and limits (docs/23). Forward-only. NOT run yet.
-- Plans and subscriptions are written by us only (admin and, later, verified payment webhooks), never by a shop.
create table public.plans (
  code text primary key check (code ~ '^[a-z][a-z0-9_]{1,31}$'),
  name text not null check (char_length(name) between 1 and 60),
  limits jsonb not null default '{}'::jsonb check (jsonb_typeof(limits) = 'object'),
  trial_days integer not null default 0 check (trial_days between 0 and 90),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table public.subscriptions (
  shop_id uuid primary key references public.shops (id) on delete cascade,
  plan_code text not null references public.plans (code),
  status text not null check (status in ('trialing', 'active', 'past_due', 'grace', 'canceled', 'expired', 'paused')),
  current_period_start timestamptz not null,
  current_period_end timestamptz not null check (current_period_end > current_period_start),
  grace_until timestamptz,
  version integer not null default 1
);
create table public.shop_limit_overrides (
  shop_id uuid not null references public.shops (id) on delete cascade,
  meter_key text not null check (meter_key in ('ai_message', 'voice_minute', 'image_analysis', 'template_message', 'sms', 'assistant_run')),
  max_per_period integer check (max_per_period >= 0), -- null: no limit
  primary key (shop_id, meter_key)
);
create table public.usage_records (
  shop_id uuid not null references public.shops (id) on delete cascade,
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 200),
  meter_key text not null check (meter_key in ('ai_message', 'voice_minute', 'image_analysis', 'template_message', 'sms', 'assistant_run')),
  quantity integer not null check (quantity > 0),
  created_at timestamptz not null default now(),
  primary key (shop_id, idempotency_key)
);
create table public.usage_rollups (
  shop_id uuid not null references public.shops (id) on delete cascade,
  meter_key text not null check (meter_key in ('ai_message', 'voice_minute', 'image_analysis', 'template_message', 'sms', 'assistant_run')),
  period_start timestamptz not null,
  quantity integer not null default 0 check (quantity >= 0),
  primary key (shop_id, meter_key, period_start)
);

alter table public.plans enable row level security;
alter table public.subscriptions enable row level security;
alter table public.shop_limit_overrides enable row level security;
alter table public.usage_records enable row level security;
alter table public.usage_rollups enable row level security;
revoke all on public.plans, public.subscriptions, public.shop_limit_overrides, public.usage_records, public.usage_rollups from public, anon, authenticated, app_api, app_worker;

grant select on public.plans, public.subscriptions, public.shop_limit_overrides, public.usage_records, public.usage_rollups to app_api, app_worker;
grant insert on public.usage_records, public.usage_rollups to app_api, app_worker;
grant update (quantity) on public.usage_rollups to app_api, app_worker;

create policy plans_read on public.plans for select to app_api, app_worker using (true);
create policy subscriptions_read on public.subscriptions for select to app_api, app_worker using (shop_id = private.current_shop_id());
create policy shop_limit_overrides_read on public.shop_limit_overrides for select to app_api, app_worker using (shop_id = private.current_shop_id());
create policy usage_records_read on public.usage_records for select to app_api, app_worker using (shop_id = private.current_shop_id());
create policy usage_records_insert on public.usage_records for insert to app_api, app_worker with check (shop_id = private.current_shop_id());
create policy usage_rollups_read on public.usage_rollups for select to app_api, app_worker using (shop_id = private.current_shop_id());
create policy usage_rollups_insert on public.usage_rollups for insert to app_api, app_worker with check (shop_id = private.current_shop_id());
create policy usage_rollups_update on public.usage_rollups for update to app_api, app_worker using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());
