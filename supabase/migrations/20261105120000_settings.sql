-- Phase 11, migration 9: shop settings (docs/01 section 5, docs/02 section 28).
-- Forward-only. Written without a database: NOT run against a real database yet.
--
--   1. public.shop_settings    order mode and limit, delivery methods, AI provider, notification channels
--   2. public.shop_languages   the dashboard language and the languages customers use
--   3. private.update_shop_basics  the one controlled way to change name, timezone, default language and (in onboarding) currency
-- Retention stays in shop_privacy_settings (phase 9). Assistant autonomy is NOT here: it lives in ai_agents.autonomy_level
-- (migration 6, human only) and gets its screen with the AI phases; this phase only reserves its place in the contract.

-- ---------------------------------------------------------------- 1. shop_settings

create table public.shop_settings (
  shop_id uuid primary key references public.shops (id) on delete cascade,
  -- Deviation from docs/01 section 5: 'automatic' (not 'auto'), the same word the wizard and the API use.
  order_mode text not null default 'automatic' check (order_mode in ('automatic', 'approval')),
  -- Largest order the AI may create by itself, in minor units of the SHOP's currency.
  auto_order_limit_minor bigint check (auto_order_limit_minor is null or auto_order_limit_minor between 1 and 1000000000),
  delivery_methods text[] not null default array['own_riders', 'couriers'] check (cardinality(delivery_methods) between 1 and 2 and delivery_methods <@ array['own_riders', 'couriers']),
  ai_provider_key text not null default 'openai' check (ai_provider_key in ('openai', 'anthropic', 'google')),
  notification_prefs jsonb not null default '{"channels": ["web", "email"]}'::jsonb
    check (jsonb_typeof(notification_prefs) = 'object' and jsonb_typeof(notification_prefs -> 'channels') = 'array' and pg_column_size(notification_prefs) <= 1024),
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shop_settings_limit_matches_mode check ((order_mode = 'automatic') = (auto_order_limit_minor is not null))
);
create trigger shop_settings_updated_at before update on public.shop_settings
  for each row execute function private.set_updated_at();
create trigger shop_settings_human_only before insert or update on public.shop_settings
  for each row execute function private.require_human_actor();

-- ---------------------------------------------------------------- 2. shop_languages

create table public.shop_languages (
  shop_id uuid not null references public.shops (id) on delete cascade,
  language_code text not null references public.languages (code),
  role text not null check (role in ('dashboard', 'customer')),
  created_at timestamptz not null default now(),
  primary key (shop_id, language_code, role)
);
-- Exactly one dashboard language per shop. "At least one customer language" is kept by the service, which always replaces
-- the whole set in one transaction.
create unique index shop_languages_one_dashboard on public.shop_languages (shop_id) where role = 'dashboard';
create trigger shop_languages_human_only before insert or update or delete on public.shop_languages
  for each row execute function private.require_human_actor();

-- ---------------------------------------------------------------- RLS and grants

alter table public.shop_settings enable row level security;
alter table public.shop_languages enable row level security;
revoke all on public.shop_settings, public.shop_languages from public, anon, authenticated, app_api, app_worker;

-- No client (Supabase role) access: the API serves them. The job role reads settings (for example notification channels).
grant select, insert on public.shop_settings to app_api;
grant update (order_mode, auto_order_limit_minor, delivery_methods, ai_provider_key, notification_prefs, updated_by) on public.shop_settings to app_api;
grant select on public.shop_settings to app_worker;
grant select, insert, delete on public.shop_languages to app_api;
grant select on public.shop_languages to app_worker;

create policy shop_settings_backend_all on public.shop_settings for all to app_api, app_worker
  using (shop_id = private.current_shop_id())
  with check (shop_id = private.current_shop_id());
create policy shop_languages_backend_all on public.shop_languages for all to app_api, app_worker
  using (shop_id = private.current_shop_id())
  with check (shop_id = private.current_shop_id());

-- ---------------------------------------------------------------- 3. update_shop_basics

-- app_api has no UPDATE on shops. This is the controlled way to change what a shop settings screen may change. Same checks as
-- private.complete_onboarding (the shop of the transaction, an active member with settings.write). NULL means "keep".
-- The business country never changes here. The currency changes only while the shop is still in onboarding: once orders and
-- payments exist a currency change needs its own flow (CD041).
create function private.update_shop_basics(p_shop uuid, p_name text, p_language text, p_timezone text, p_currency text) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  if p_shop is null or p_shop is distinct from private.current_shop_id() or private.current_user_id() is null then
    raise exception 'settings request does not match the request context' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from public.memberships m
    join public.role_permissions rp on rp.role_id = m.role_id
    where m.shop_id = p_shop and m.user_id = private.current_user_id() and m.status = 'active' and rp.permission_key = 'settings.write'
  ) then
    raise exception 'settings.write is required' using errcode = '42501';
  end if;
  select s.status into v_status from public.shops s where s.id = p_shop;
  if v_status is null or v_status not in ('onboarding', 'active') then
    raise exception 'shop settings cannot be changed in status %', coalesce(v_status, 'unknown') using errcode = 'CD040';
  end if;
  if p_currency is not null and v_status <> 'onboarding' then
    raise exception 'the currency can only be changed while the shop is in onboarding' using errcode = 'CD041';
  end if;
  update public.shops
     set name = coalesce(btrim(p_name), name),
         default_language = coalesce(p_language, default_language),
         timezone = coalesce(p_timezone, timezone),
         default_currency = coalesce(p_currency, default_currency)
   where id = p_shop;
end
$$;
revoke all on function private.update_shop_basics(uuid, text, text, text, text) from public;
grant execute on function private.update_shop_basics(uuid, text, text, text, text) to app_api;
