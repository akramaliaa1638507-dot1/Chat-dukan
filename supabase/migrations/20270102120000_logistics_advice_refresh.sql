-- Phase 181, migration 70: advice older than 24 hours may be replaced (owner approved). NOT run yet.
create or replace function private.ai_advise_exception(p_exception_id uuid, p_action text, p_ask_for text[], p_agent_id uuid, p_run_id uuid)
returns table (advice_id uuid, created boolean)
language plpgsql security definer set search_path = ''
as $$
declare
  v_shop uuid := private.ai_report_shop(1);
  v_kind text;
  v_id uuid;
begin
  if not exists (select 1 from public.ai_agents a where a.id = p_agent_id and a.shop_id = v_shop and a.kind = 'logistics_exception')
     or not exists (select 1 from public.ai_agent_runs r where r.id = p_run_id and r.shop_id = v_shop and r.agent_id = p_agent_id) then
    raise exception 'the agent or the run is not allowed here' using errcode = 'CD137';
  end if;
  select x.kind into v_kind from public.delivery_exceptions x where x.shop_id = v_shop and x.id = p_exception_id and x.status = 'open';
  if not found then raise exception 'no open exception' using errcode = 'CD170'; end if;
  if p_action = 'ask_customer_address' and v_kind <> 'ambiguous_address' then
    raise exception 'an address question fits an address problem only' using errcode = 'CD171';
  end if;
  insert into public.delivery_exception_advice (shop_id, exception_id, agent_id, run_id, action, ask_for)
  values (v_shop, p_exception_id, p_agent_id, p_run_id, p_action, p_ask_for)
  on conflict (shop_id, exception_id) do update
    set agent_id = excluded.agent_id, run_id = excluded.run_id, action = excluded.action, ask_for = excluded.ask_for, created_at = now()
    where delivery_exception_advice.created_at < now() - interval '24 hours'
  returning id into v_id;
  if v_id is not null then return query select v_id, true; return; end if;
  return query select a.id, false from public.delivery_exception_advice a where a.shop_id = v_shop and a.exception_id = p_exception_id;
end $$;
