-- Phase 233, migration 88: subscription events of ANY payment provider (docs/23). Forward-only. NOT run yet.
-- A new provider needs no new table and no change here: it sends its own name, ids and price reference.
alter table public.subscriptions
  add column provider text check (provider ~ '^[a-z][a-z0-9_]{1,31}$'),
  add column provider_subscription_ref text check (char_length(provider_subscription_ref) between 1 and 200),
  add column provider_event_at timestamptz;

-- Which price of a provider means which of our plans.
create table public.billing_plan_prices (
  provider text not null check (provider ~ '^[a-z][a-z0-9_]{1,31}$'),
  price_ref text not null check (char_length(price_ref) between 1 and 200),
  plan_code text not null references public.plans (code),
  primary key (provider, price_ref)
);
-- Every handled event once. Ids only, no payload.
create table public.billing_events (
  provider text not null,
  event_ref text not null check (char_length(event_ref) between 1 and 200),
  target_shop uuid not null,
  outcome text not null check (outcome in ('applied', 'stale', 'other_subscription')),
  occurred_at timestamptz not null,
  received_at timestamptz not null default clock_timestamp(),
  primary key (provider, event_ref)
);
alter table public.billing_plan_prices enable row level security;
alter table public.billing_events enable row level security;
revoke all on public.billing_plan_prices, public.billing_events from public, anon, authenticated, app_api, app_worker, app_platform_ai;

-- The only way a provider event changes a subscription. The caller must have verified the provider's signature.
-- Results: applied, duplicate, stale, other_subscription, unknown_shop, unknown_price (the last two are not recorded, so a retry works).
create function private.apply_billing_event(p_provider text, p_event text, p_occurred timestamptz, p_shop uuid, p_sub text, p_price text,
  p_status text, p_start timestamptz, p_end timestamptz, p_grace timestamptz)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_plan text;
  v_now public.subscriptions%rowtype;
  v_outcome text := 'applied';
begin
  -- One event at a time per shop, also for the first one (no row to lock yet).
  perform pg_advisory_xact_lock(hashtextextended(p_shop::text, 233));
  if exists (select 1 from public.billing_events e where e.provider = p_provider and e.event_ref = p_event) then
    return 'duplicate';
  end if;
  if not exists (select 1 from public.shops h where h.id = p_shop) then
    return 'unknown_shop';
  end if;
  select pp.plan_code into v_plan from public.billing_plan_prices pp where pp.provider = p_provider and pp.price_ref = p_price;
  if v_plan is null then
    return 'unknown_price';
  end if;
  select * into v_now from public.subscriptions s where s.shop_id = p_shop;
  if found and v_now.provider = p_provider and v_now.provider_subscription_ref = p_sub and v_now.provider_event_at > p_occurred then
    v_outcome := 'stale';
  -- The end of an OLD subscription must not stop a newer one.
  elsif found and v_now.provider is not null and (v_now.provider, v_now.provider_subscription_ref) is distinct from (p_provider, p_sub)
    and p_status not in ('active', 'trialing') then
    v_outcome := 'other_subscription';
  else
    insert into public.subscriptions (shop_id, plan_code, status, current_period_start, current_period_end, grace_until, provider, provider_subscription_ref, provider_event_at)
      values (p_shop, v_plan, p_status, p_start, p_end, p_grace, p_provider, p_sub, p_occurred)
      on conflict (shop_id) do update set plan_code = excluded.plan_code, status = excluded.status, current_period_start = excluded.current_period_start,
        current_period_end = excluded.current_period_end, grace_until = excluded.grace_until, provider = excluded.provider,
        provider_subscription_ref = excluded.provider_subscription_ref, provider_event_at = excluded.provider_event_at, version = public.subscriptions.version + 1;
  end if;
  insert into public.billing_events (provider, event_ref, target_shop, outcome, occurred_at) values (p_provider, p_event, p_shop, v_outcome, p_occurred);
  return v_outcome;
end
$$;
revoke all on function private.apply_billing_event(text, text, timestamptz, uuid, text, text, text, timestamptz, timestamptz, timestamptz) from public;
grant execute on function private.apply_billing_event(text, text, timestamptz, uuid, text, text, text, timestamptz, timestamptz, timestamptz) to app_worker;
