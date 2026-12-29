-- Phase 249, migration 97: staff see and set the company AI budget (platform scope, USD). Forward-only.
-- Read: support, finance, engineer, super_admin. Change: finance, super_admin. No budget row means company AI calls are refused.
create function private.admin_ai_company_budget()
returns jsonb language plpgsql security definer stable set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'finance', 'engineer', 'super_admin']);
  return coalesce((select jsonb_agg(jsonb_build_object('period', b.period, 'limit_micros', b.limit_micros, 'max_run_micros', b.max_run_micros, 'max_steps', b.max_steps,
      'spent_micros', (select coalesce(sum(r.cost_micro), 0) from public.platform_ai_runs r
        where r.currency = 'USD' and r.created_at >= date_trunc(b.period, now() at time zone 'utc') at time zone 'utc')) order by b.period)
    from public.ai_budgets b where b.scope_type = 'platform' and b.shop_id is null and b.agent_kind = 'company_assistant'), '[]'::jsonb);
end
$$;

create function private.admin_ai_set_company_budget(p_period text, p_limit bigint, p_max_run bigint, p_steps integer, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['finance', 'super_admin']);
  perform private.ai_admin_log('budget', 'company', jsonb_build_object('period', p_period, 'limit_micros', p_limit, 'max_run_micros', p_max_run, 'max_steps', p_steps), p_reason);
  insert into public.ai_budgets (scope_type, shop_id, agent_kind, period, limit_micros, max_run_micros, max_steps)
    values ('platform', null, 'company_assistant', p_period, p_limit, p_max_run, p_steps)
    on conflict (scope_type, coalesce(shop_id, '00000000-0000-0000-0000-000000000000'::uuid), agent_kind, period)
    do update set limit_micros = excluded.limit_micros, max_run_micros = excluded.max_run_micros, max_steps = excluded.max_steps;
end
$$;

revoke all on function private.admin_ai_company_budget(), private.admin_ai_set_company_budget(text, bigint, bigint, integer, text) from public;
grant execute on function private.admin_ai_company_budget(), private.admin_ai_set_company_budget(text, bigint, bigint, integer, text) to app_api;
