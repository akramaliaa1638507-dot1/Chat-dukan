-- Phase 253, migration 101: platform staff read recent AI runs. Forward-only. Read only: no message, input or output text.
create function private.admin_ai_runs(p_failed_only boolean)
returns jsonb language plpgsql security definer stable set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'engineer', 'super_admin']);
  return coalesce((select jsonb_agg(to_jsonb(t) order by t.started_at desc) from (
    select * from (
      select r.id, r.shop_id, s.name as shop_name, r.agent_kind as agent, r.status, r.end_reason as reason, r.steps,
             r.cost_micros as cost_micro, s.default_currency as currency, r.started_at
      from public.ai_agent_runs r left join public.shops s on s.id = r.shop_id
      where not p_failed_only or r.status in ('failed', 'stopped')
      union all
      select p.id, null::uuid, null::text, 'company_assistant', p.status, p.error_reason, null::integer,
             p.cost_micro, p.currency, p.created_at
      from public.platform_ai_runs p
      where not p_failed_only or p.status <> 'ok'
    ) u order by u.started_at desc limit 50) t), '[]'::jsonb);
end
$$;
revoke all on function private.admin_ai_runs(boolean) from public;
grant execute on function private.admin_ai_runs(boolean) to app_api;
