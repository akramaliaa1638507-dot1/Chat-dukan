-- Phase 258, migration 104: platform staff read AI figures per agent and the busiest shops. Forward-only. Counts and cost only, no text.
create index ai_runs_created_at on public.ai_runs (created_at);

create function private.admin_ai_usage(p_days integer)
returns jsonb language plpgsql security definer stable set search_path = ''
as $$
declare v_since timestamptz; v_agents jsonb; v_shops jsonb; v_refused bigint;
begin
  perform private.platform_admin_require(array['support', 'engineer', 'finance', 'super_admin']);
  if p_days is null or p_days not in (1, 7, 30) then
    raise exception 'days must be 1, 7 or 30' using errcode = 'CD067';
  end if;
  v_since := now() - make_interval(days => p_days);

  -- "failed" is a broken provider or a bad answer. "refused" is our own rules saying no (budget, switch, no route).
  with calls as (
    select r.agent_kind as agent, r.shop_id, r.status, r.cost_micro, r.currency, r.duration_ms from public.ai_runs r where r.created_at > v_since
    union all
    select 'company_assistant', null::uuid, p.status, p.cost_micro, p.currency, p.duration_ms from public.platform_ai_runs p where p.created_at > v_since
  ),
  money as (
    select agent, shop_id, currency, sum(cost_micro)::bigint as cost_micro from calls where currency is not null group by agent, shop_id, currency
  ),
  agents as (
    select c.agent, count(*) as calls,
           count(*) filter (where c.status in ('provider_failed', 'bad_output')) as failed,
           count(*) filter (where c.status not in ('ok', 'provider_failed', 'bad_output')) as refused,
           coalesce(round(avg(c.duration_ms) filter (where c.status = 'ok')), 0)::bigint as avg_ms
    from calls c group by c.agent
  ),
  busy as (
    select c.shop_id, count(*) as calls,
           count(*) filter (where c.status in ('provider_failed', 'bad_output')) as failed,
           count(*) filter (where c.status not in ('ok', 'provider_failed', 'bad_output')) as refused
    from calls c where c.shop_id is not null group by c.shop_id order by count(*) desc, c.shop_id limit 20
  )
  select
    coalesce((select jsonb_agg(jsonb_build_object('agent', a.agent, 'calls', a.calls, 'failed', a.failed, 'refused', a.refused, 'avg_ms', a.avg_ms,
        'costs', coalesce((select jsonb_agg(jsonb_build_object('currency', t.currency, 'cost_micro', t.cost_micro) order by t.currency)
                           from (select m.currency, sum(m.cost_micro)::bigint as cost_micro from money m where m.agent = a.agent group by m.currency) t), '[]'::jsonb))
        order by a.calls desc, a.agent) from agents a), '[]'::jsonb),
    coalesce((select jsonb_agg(jsonb_build_object('shop_id', b.shop_id, 'shop_name', s.name, 'calls', b.calls, 'failed', b.failed, 'refused', b.refused,
        'costs', coalesce((select jsonb_agg(jsonb_build_object('currency', t.currency, 'cost_micro', t.cost_micro) order by t.currency)
                           from (select m.currency, sum(m.cost_micro)::bigint as cost_micro from money m where m.shop_id = b.shop_id group by m.currency) t), '[]'::jsonb))
        order by b.calls desc, b.shop_id) from busy b join public.shops s on s.id = b.shop_id), '[]'::jsonb)
  into v_agents, v_shops;

  select count(*) into v_refused from public.ai_tool_calls t where t.created_at > v_since and t.outcome = 'refused';
  return jsonb_build_object('days', p_days, 'agents', v_agents, 'shops', v_shops, 'refused_tool_calls', v_refused);
end
$$;
revoke all on function private.admin_ai_usage(integer) from public;
grant execute on function private.admin_ai_usage(integer) to app_api;
