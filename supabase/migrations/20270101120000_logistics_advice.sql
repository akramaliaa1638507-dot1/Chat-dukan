-- Phase 180a, migration 69: advice of the Logistics Exception Agent (level 1). Forward-only. NOT run yet.
-- One advice per exception. Codes only, no free text, so no customer data and no courier text can be stored.
-- Error codes: CD137 agent or run not of this shop (or wrong agent kind), CD170 exception not open, CD171 advice does not fit.
alter table public.delivery_exceptions add constraint delivery_exceptions_shop_id_id unique (shop_id, id);

create table public.delivery_exception_advice (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  exception_id uuid not null,
  agent_id uuid not null,
  run_id uuid not null,
  action text not null check (action in ('ask_customer_address', 'contact_courier', 'retry_delivery', 'return_to_shop', 'wait', 'escalate_to_person')),
  ask_for text[] not null default '{}' check (ask_for <@ array['house_street', 'city', 'landmark', 'phone_confirm']),
  created_at timestamptz not null default now(),
  constraint delivery_exception_advice_fk foreign key (shop_id, exception_id) references public.delivery_exceptions (shop_id, id) on delete cascade,
  constraint delivery_exception_advice_ask check ((action = 'ask_customer_address') = (cardinality(ask_for) > 0)),
  constraint delivery_exception_advice_one unique (shop_id, exception_id)
);
alter table public.delivery_exception_advice enable row level security;
revoke all on public.delivery_exception_advice from public, anon, authenticated;
grant select on public.delivery_exception_advice to app_api;
create policy delivery_exception_advice_api_read on public.delivery_exception_advice for select to app_api
  using (shop_id = private.current_shop_id() and 'delivery.assign' = any (coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[])));

create function private.ai_exception_context(p_exception_id uuid)
returns table (kind text, detected_at timestamptz, delivery_status text, method text, failure_reason text, failed_times int, courier_statuses text[])
language plpgsql security definer set search_path = ''
as $$
declare v_shop uuid := private.ai_report_shop(1);
begin
  return query
    select x.kind, x.detected_at, d.status::text, d.method::text, d.failure_reason_code::text,
      (select count(*)::int from public.delivery_events e where e.shop_id = v_shop and e.delivery_id = d.id and e.to_status = 'failed'),
      array(select t.mapped_status::text from public.tracking_events t join public.delivery_jobs j on j.shop_id = t.shop_id and j.id = t.job_id
             where j.shop_id = v_shop and j.delivery_id = d.id and t.mapped_status is not null order by t.occurred_at desc limit 20)
    from public.delivery_exceptions x join public.deliveries d on d.shop_id = x.shop_id and d.id = x.delivery_id
    where x.shop_id = v_shop and x.id = p_exception_id and x.status = 'open';
  if not found then raise exception 'no open exception' using errcode = 'CD170'; end if;
end $$;

create function private.ai_advise_exception(p_exception_id uuid, p_action text, p_ask_for text[], p_agent_id uuid, p_run_id uuid)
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
  on conflict (shop_id, exception_id) do nothing returning id into v_id;
  if v_id is not null then return query select v_id, true; return; end if;
  return query select a.id, false from public.delivery_exception_advice a where a.shop_id = v_shop and a.exception_id = p_exception_id;
end $$;
revoke all on function private.ai_exception_context(uuid), private.ai_advise_exception(uuid, text, text[], uuid, uuid) from public;
grant execute on function private.ai_exception_context(uuid), private.ai_advise_exception(uuid, text, text[], uuid, uuid) to app_worker;
