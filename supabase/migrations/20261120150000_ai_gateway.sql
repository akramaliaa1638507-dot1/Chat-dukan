-- Phase 24B: AI gateway tables (migration 26). Routes, models and prices are PLATFORM data (no shop_id, no grant to the backend roles:
-- the worker reads them only through the two definer functions below). ai_runs is a TENANT table (one row per gateway call of a shop).
-- No model names and no prices are seeded here: the owner chooses them (rows in ai_models and ai_routes, added by the owner in the SQL editor or by a later migration). Only the three provider keys are seeded.

create table public.ai_providers (
  key text primary key check (key in ('openai', 'anthropic', 'gemini')),
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.ai_models (
  provider_key text not null references public.ai_providers (key),
  model text not null check (char_length(model) between 1 and 100),
  supports_structured boolean not null default true,
  supports_vision boolean not null default false,
  supports_audio boolean not null default false,
  -- Integer money (no float): micro-units of the currency per one million tokens.
  input_per_million_micro bigint not null check (input_per_million_micro >= 0),
  output_per_million_micro bigint not null check (output_per_million_micro >= 0),
  currency text not null default 'USD' check (char_length(currency) = 3),
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (provider_key, model)
);

create table public.ai_routes (
  name text primary key check (name ~ '^[a-z0-9_]{1,64}$'),
  primary_provider text not null,
  primary_model text not null,
  fallback_provider text,
  fallback_model text,
  -- Which agent kinds may use the route. Empty means none.
  allowed_kinds text[] not null default '{}' check (allowed_kinds <@ array['customer_chat', 'merchant_assistant', 'company_assistant']::text[]),
  needs_vision boolean not null default false,
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  foreign key (primary_provider, primary_model) references public.ai_models (provider_key, model),
  foreign key (fallback_provider, fallback_model) references public.ai_models (provider_key, model),
  check ((fallback_provider is null) = (fallback_model is null))
);

-- One row per gateway call of a shop. Codes and numbers only: NO prompt, NO answer, NO provider text (docs/01 section 12).
-- Append only: the backend roles get INSERT and SELECT, never UPDATE or DELETE. Rows go with the shop (data map: shop_cascade).
create table public.ai_runs (
  id uuid primary key default gen_random_uuid(),
  correlation_id text not null check (char_length(correlation_id) between 1 and 100),
  shop_id uuid not null references public.shops (id) on delete cascade,
  agent_kind text not null check (agent_kind in ('customer_chat', 'merchant_assistant', 'company_assistant')),
  agent_id uuid not null,
  route text not null check (char_length(route) between 1 and 64),
  status text not null check (status in ('ok', 'blocked', 'over_budget', 'scope_denied', 'no_route', 'provider_failed', 'bad_output')),
  provider text check (provider is null or provider in ('openai', 'anthropic', 'gemini')),
  model text check (model is null or char_length(model) <= 100),
  route_used text check (route_used is null or route_used in ('primary', 'fallback')),
  attempts int not null default 0 check (attempts >= 0),
  input_tokens int not null default 0 check (input_tokens >= 0),
  output_tokens int not null default 0 check (output_tokens >= 0),
  cost_micro bigint not null default 0 check (cost_micro >= 0),
  currency text check (currency is null or char_length(currency) = 3),
  duration_ms int not null default 0 check (duration_ms >= 0),
  error_reason text check (error_reason is null or char_length(error_reason) <= 64),
  created_at timestamptz not null default now()
);
create index ai_runs_shop_created on public.ai_runs (shop_id, created_at desc);
create index ai_runs_shop_kind_created on public.ai_runs (shop_id, agent_kind, created_at desc);

insert into public.ai_providers (key) values ('openai'), ('anthropic'), ('gemini');

alter table public.ai_providers enable row level security;
alter table public.ai_models enable row level security;
alter table public.ai_routes enable row level security;
alter table public.ai_runs enable row level security;

revoke all on public.ai_providers, public.ai_models, public.ai_routes, public.ai_runs
  from public, anon, authenticated, app_api, app_worker, app_platform_ai;

-- ai_runs: the worker writes one row per call; the API may read them later (usage screens, phase 33). Pinned to the transaction's shop.
grant select, insert on public.ai_runs to app_worker;
grant select on public.ai_runs to app_api;
create policy ai_runs_backend_all on public.ai_runs for all to app_api, app_worker
  using (shop_id = private.current_shop_id())
  with check (shop_id = private.current_shop_id());

-- ---------------------------------------------------------------- readers (definer; the tables have no grants)

-- The route as the gateway needs it, or null. A route is returned only when it is active, its primary model and provider are usable
-- and (for a vision route) the primary model can see. A fallback that is not usable is returned as null instead of failing the route.
create function private.ai_get_route(p_name text) returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'primary', jsonb_build_object('provider', r.primary_provider, 'model', r.primary_model),
    'fallback', (
      select jsonb_build_object('provider', r.fallback_provider, 'model', r.fallback_model)
      from public.ai_models fm join public.ai_providers fp on fp.key = fm.provider_key
      where r.fallback_provider is not null and fm.provider_key = r.fallback_provider and fm.model = r.fallback_model
        and fm.active and fp.enabled and fm.supports_structured and (not r.needs_vision or fm.supports_vision)
    ),
    'allowed_kinds', to_jsonb(r.allowed_kinds),
    'needs_vision', r.needs_vision
  )
  from public.ai_routes r
  join public.ai_models pm on pm.provider_key = r.primary_provider and pm.model = r.primary_model
  join public.ai_providers pp on pp.key = pm.provider_key
  where r.name = p_name and r.active and pm.active and pp.enabled and pm.supports_structured and (not r.needs_vision or pm.supports_vision);
$$;

create function private.ai_get_price(p_provider text, p_model text) returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'input_per_million_micro', m.input_per_million_micro,
    'output_per_million_micro', m.output_per_million_micro,
    'currency', m.currency
  )
  from public.ai_models m join public.ai_providers p on p.key = m.provider_key
  where m.provider_key = p_provider and m.model = p_model and m.active and p.enabled;
$$;

-- Budget check for ONE shop and agent kind (docs/05 section 3.1 item 3). Allowed only when ALL of these hold:
--   the shop is the transaction's own shop, at least one budget row exists (no budget means refused: fail closed),
--   and for every period that has a budget (UTC day, UTC month) the cost already recorded is below the limit.
-- The currency of a budget is the shop's default currency. A call is checked BEFORE it is made, so one call can run over the limit by its own cost.
create function private.ai_budget_check(p_shop uuid, p_kind text) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_currency text;
  b record;
  v_spent bigint;
  v_found boolean := false;
begin
  if p_shop is null or p_shop is distinct from private.current_shop_id() then
    return jsonb_build_object('allowed', false, 'currency', null);
  end if;
  select s.default_currency into v_currency from public.shops s where s.id = p_shop;
  if v_currency is null then
    return jsonb_build_object('allowed', false, 'currency', null);
  end if;
  for b in select period, limit_micros from public.ai_budgets where scope_type = 'shop' and shop_id = p_shop and agent_kind = p_kind loop
    v_found := true;
    select coalesce(sum(r.cost_micro), 0) into v_spent
    from public.ai_runs r
    where r.shop_id = p_shop and r.agent_kind = p_kind
      and r.created_at >= case b.period
        when 'day' then date_trunc('day', now() at time zone 'utc') at time zone 'utc'
        else date_trunc('month', now() at time zone 'utc') at time zone 'utc'
      end;
    if v_spent >= b.limit_micros then
      return jsonb_build_object('allowed', false, 'currency', v_currency);
    end if;
  end loop;
  return jsonb_build_object('allowed', v_found, 'currency', v_currency);
end
$$;

revoke all on function private.ai_get_route(text), private.ai_get_price(text, text), private.ai_budget_check(uuid, text) from public;
grant execute on function private.ai_get_route(text), private.ai_get_price(text, text), private.ai_budget_check(uuid, text) to app_worker;
