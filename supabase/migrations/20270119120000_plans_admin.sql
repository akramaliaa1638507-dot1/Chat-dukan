-- Phase 230, migration 87: the admin path for plans, subscriptions and shop exceptions (docs/23). Forward-only. NOT run yet.
-- Read: support, finance, super_admin. Change: finance, super_admin (Claude's proposal; owner to confirm). Admin with MFA only.
-- Every change needs a written reason and is kept in a log that has no update and no delete path.
create table public.billing_admin_changes (
  id uuid primary key default gen_random_uuid(),
  action text not null check (action in ('plan', 'subscription', 'override')),
  target text not null check (char_length(target) between 1 and 80), -- plan code or shop id
  details jsonb not null,
  reason text not null check (char_length(reason) between 1 and 300),
  changed_by uuid references auth.users (id) on delete set null,
  changed_at timestamptz not null default clock_timestamp()
);
create index billing_admin_changes_recent_idx on public.billing_admin_changes (changed_at desc, id desc);
alter table public.billing_admin_changes enable row level security;
revoke all on public.billing_admin_changes from public, anon, authenticated, app_api, app_worker, app_platform_ai;

create function private.billing_admin_log(p_action text, p_target text, p_details jsonb, p_reason text)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_reason is null or char_length(btrim(p_reason)) not between 1 and 300 then
    raise exception 'a reason of 1 to 300 characters is needed' using errcode = 'CD067';
  end if;
  insert into public.billing_admin_changes (action, target, details, reason, changed_by)
    values (p_action, p_target, p_details, btrim(p_reason), private.current_user_id());
end
$$;

create function private.admin_list_plans()
returns table (code text, name text, limits jsonb, trial_days integer, active boolean)
language plpgsql security definer stable
set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'finance', 'super_admin']);
  return query select p.code, p.name, p.limits, p.trial_days, p.active from public.plans p order by p.code limit 100;
end
$$;

create function private.admin_save_plan(p_code text, p_name text, p_limits jsonb, p_trial_days integer, p_active boolean, p_reason text)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['finance', 'super_admin']);
  insert into public.plans (code, name, limits, trial_days, active) values (p_code, p_name, p_limits, p_trial_days, p_active)
    on conflict (code) do update set name = excluded.name, limits = excluded.limits, trial_days = excluded.trial_days, active = excluded.active;
  perform private.billing_admin_log('plan', p_code, jsonb_build_object('name', p_name, 'limits', p_limits, 'trial_days', p_trial_days, 'active', p_active), p_reason);
end
$$;

create function private.admin_list_shop_plans(p_query text)
returns table (shop_id uuid, shop_name text, created_at timestamptz, plan_code text, status text, current_period_start timestamptz, current_period_end timestamptz, grace_until timestamptz, overrides jsonb)
language plpgsql security definer stable
set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'finance', 'super_admin']);
  return query
    select h.id, h.name::text, h.created_at, s.plan_code, s.status, s.current_period_start, s.current_period_end, s.grace_until,
      coalesce((select jsonb_object_agg(o.meter_key, o.max_per_period) from public.shop_limit_overrides o where o.shop_id = h.id), '{}'::jsonb)
    from public.shops h left join public.subscriptions s on s.shop_id = h.id
    where p_query is null or strpos(lower(h.name), lower(p_query)) > 0 or h.id::text = p_query
    order by h.created_at desc limit 100;
end
$$;

create function private.admin_set_subscription(p_shop uuid, p_plan text, p_status text, p_start timestamptz, p_end timestamptz, p_grace timestamptz, p_reason text)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['finance', 'super_admin']);
  if not exists (select 1 from public.shops where id = p_shop) then
    raise exception 'no such shop' using errcode = 'CD071';
  end if;
  if not exists (select 1 from public.plans where code = p_plan and active) then
    raise exception 'no such active plan' using errcode = 'CD067';
  end if;
  insert into public.subscriptions (shop_id, plan_code, status, current_period_start, current_period_end, grace_until)
    values (p_shop, p_plan, p_status, p_start, p_end, p_grace)
    on conflict (shop_id) do update set plan_code = excluded.plan_code, status = excluded.status, current_period_start = excluded.current_period_start,
      current_period_end = excluded.current_period_end, grace_until = excluded.grace_until, version = public.subscriptions.version + 1;
  perform private.billing_admin_log('subscription', p_shop::text, jsonb_build_object('plan_code', p_plan, 'status', p_status, 'start', p_start, 'end', p_end, 'grace_until', p_grace), p_reason);
end
$$;

-- p_clear removes the exception. Otherwise p_max null means "no limit".
create function private.admin_set_limit_override(p_shop uuid, p_meter text, p_max integer, p_clear boolean, p_reason text)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['finance', 'super_admin']);
  if not exists (select 1 from public.shops where id = p_shop) then
    raise exception 'no such shop' using errcode = 'CD071';
  end if;
  if p_clear then
    delete from public.shop_limit_overrides where shop_id = p_shop and meter_key = p_meter;
    if not found then
      raise exception 'no such exception' using errcode = 'CD071';
    end if;
  else
    insert into public.shop_limit_overrides (shop_id, meter_key, max_per_period) values (p_shop, p_meter, p_max)
      on conflict (shop_id, meter_key) do update set max_per_period = excluded.max_per_period;
  end if;
  perform private.billing_admin_log('override', p_shop::text, jsonb_build_object('meter', p_meter, 'max', p_max, 'clear', p_clear), p_reason);
end
$$;

revoke all on function private.billing_admin_log(text, text, jsonb, text) from public;
revoke all on function private.admin_list_plans() from public;
revoke all on function private.admin_save_plan(text, text, jsonb, integer, boolean, text) from public;
revoke all on function private.admin_list_shop_plans(text) from public;
revoke all on function private.admin_set_subscription(uuid, text, text, timestamptz, timestamptz, timestamptz, text) from public;
revoke all on function private.admin_set_limit_override(uuid, text, integer, boolean, text) from public;
grant execute on function private.admin_list_plans() to app_api;
grant execute on function private.admin_save_plan(text, text, jsonb, integer, boolean, text) to app_api;
grant execute on function private.admin_list_shop_plans(text) to app_api;
grant execute on function private.admin_set_subscription(uuid, text, text, timestamptz, timestamptz, timestamptz, text) to app_api;
grant execute on function private.admin_set_limit_override(uuid, text, integer, boolean, text) to app_api;
