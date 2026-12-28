-- Phase 246, migration 94: platform staff read one shop's use in its current period (docs/23). Forward-only. Read only.
-- The period is picked as in consumeUsage; rollup rows were written with millisecond times, hence date_trunc.
create function private.admin_shop_usage(p_shop uuid)
returns table (code text, name text, limits jsonb, status text, grace_until timestamptz, period_end timestamptz, trial_ends timestamptz, overrides jsonb, used jsonb, extra jsonb)
language plpgsql security definer stable
set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'finance', 'super_admin']);
  if not exists (select 1 from public.shops x where x.id = p_shop) then
    raise exception 'no such shop' using errcode = 'CD071';
  end if;
  return query
    select p.code::text, p.name::text, p.limits, s.status::text, s.grace_until, s.current_period_end,
      case when s.shop_id is null then h.created_at + make_interval(days => p.trial_days) end,
      coalesce((select jsonb_object_agg(o.meter_key, o.max_per_period) from public.shop_limit_overrides o where o.shop_id = h.id), '{}'::jsonb),
      coalesce((select jsonb_object_agg(r.meter_key, r.quantity) from public.usage_rollups r
                 where r.shop_id = h.id and r.period_start = date_trunc('milliseconds', coalesce(s.current_period_start, h.created_at))), '{}'::jsonb),
      coalesce((select jsonb_object_agg(t.meter_key, t.balance) from public.usage_topups t where t.shop_id = h.id), '{}'::jsonb)
    from public.shops h
    left join public.subscriptions s on s.shop_id = h.id
    join public.plans p on p.code = coalesce(s.plan_code, 'trial')
    where h.id = p_shop;
end
$$;
revoke all on function private.admin_shop_usage(uuid) from public;
grant execute on function private.admin_shop_usage(uuid) to app_api;
