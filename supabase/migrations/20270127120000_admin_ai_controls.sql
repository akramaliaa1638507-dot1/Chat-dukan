-- Phase 247, migration 95: platform staff stop AI and set a shop's AI budget (old 51, docs/23). Forward-only.
-- Read: support, finance, engineer, super_admin. Stop or start: engineer, super_admin. Budget: finance, super_admin.
-- A staff hold on one shop is its own table, so the shop owner's switch can never lift it.
create table public.ai_staff_holds (
  target_shop_id uuid primary key references public.shops (id) on delete cascade,
  reason text not null check (char_length(reason) between 1 and 300),
  set_by uuid references auth.users (id) on delete set null,
  set_at timestamptz not null default clock_timestamp()
);
create table public.ai_admin_changes (
  id uuid primary key default gen_random_uuid(),
  action text not null check (action in ('switch', 'hold', 'budget')),
  target text not null check (char_length(target) between 1 and 80),
  details jsonb not null,
  reason text not null check (char_length(reason) between 1 and 300),
  changed_by uuid references auth.users (id) on delete set null,
  changed_at timestamptz not null default clock_timestamp()
);
alter table public.ai_staff_holds enable row level security;
alter table public.ai_admin_changes enable row level security;
revoke all on public.ai_staff_holds, public.ai_admin_changes from public, anon, authenticated, app_api, app_worker, app_platform_ai;

create function private.ai_admin_log(p_action text, p_target text, p_details jsonb, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if p_reason is null or char_length(btrim(p_reason)) not between 1 and 300 then
    raise exception 'a reason of 1 to 300 characters is needed' using errcode = 'CD067';
  end if;
  insert into public.ai_admin_changes (action, target, details, reason, changed_by)
    values (p_action, p_target, p_details, btrim(p_reason), private.current_user_id());
end
$$;

create function private.admin_ai_switches()
returns jsonb language plpgsql security definer stable set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'finance', 'engineer', 'super_admin']);
  return coalesce((select jsonb_agg(jsonb_build_object('target', k.target, 'state', k.state, 'reason', k.reason, 'set_at', k.set_at) order by k.target)
    from public.ai_kill_switches k where k.scope_type = 'platform' and k.agent_kind is null and k.tool_key is null), '[]'::jsonb);
end
$$;

create function private.admin_ai_set_switch(p_target text, p_blocked boolean, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['engineer', 'super_admin']);
  perform private.ai_admin_log('switch', p_target, jsonb_build_object('blocked', p_blocked), p_reason);
  insert into public.ai_kill_switches (scope_type, shop_id, target, agent_kind, tool_key, state, reason, set_by)
    values ('platform', null, p_target, null, null, case when p_blocked then 'blocked' else 'released' end, btrim(p_reason), private.current_user_id())
    on conflict (scope_type, coalesce(shop_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(target, ''), coalesce(agent_kind, ''), coalesce(tool_key, ''))
    do update set state = excluded.state, reason = excluded.reason, set_by = excluded.set_by, set_at = now();
end
$$;

create function private.admin_ai_shop(p_shop uuid)
returns jsonb language plpgsql security definer stable set search_path = ''
as $$
declare v_currency text;
begin
  perform private.platform_admin_require(array['support', 'finance', 'engineer', 'super_admin']);
  select s.default_currency into v_currency from public.shops s where s.id = p_shop;
  if not found then raise exception 'no such shop' using errcode = 'CD071'; end if;
  return jsonb_build_object(
    'currency', v_currency,
    'hold', (select jsonb_build_object('reason', h.reason, 'set_at', h.set_at) from public.ai_staff_holds h where h.target_shop_id = p_shop),
    'budgets', coalesce((select jsonb_agg(jsonb_build_object('agent_kind', b.agent_kind, 'period', b.period, 'limit_micros', b.limit_micros,
        'max_run_micros', b.max_run_micros, 'max_steps', b.max_steps) order by b.agent_kind, b.period)
      from public.ai_budgets b where b.scope_type = 'shop' and b.shop_id = p_shop), '[]'::jsonb));
end
$$;

create function private.admin_ai_set_hold(p_shop uuid, p_held boolean, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['engineer', 'super_admin']);
  if not exists (select 1 from public.shops where id = p_shop) then raise exception 'no such shop' using errcode = 'CD071'; end if;
  perform private.ai_admin_log('hold', p_shop::text, jsonb_build_object('held', p_held), p_reason);
  if p_held then
    insert into public.ai_staff_holds (target_shop_id, reason, set_by) values (p_shop, btrim(p_reason), private.current_user_id())
      on conflict (target_shop_id) do update set reason = excluded.reason, set_by = excluded.set_by, set_at = clock_timestamp();
  else
    delete from public.ai_staff_holds where target_shop_id = p_shop;
  end if;
end
$$;

create function private.admin_ai_set_budget(p_shop uuid, p_kind text, p_period text, p_limit bigint, p_max_run bigint, p_steps integer, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['finance', 'super_admin']);
  if not exists (select 1 from public.shops where id = p_shop) then raise exception 'no such shop' using errcode = 'CD071'; end if;
  perform private.ai_admin_log('budget', p_shop::text, jsonb_build_object('agent_kind', p_kind, 'period', p_period, 'limit_micros', p_limit, 'max_run_micros', p_max_run, 'max_steps', p_steps), p_reason);
  insert into public.ai_budgets (scope_type, shop_id, agent_kind, period, limit_micros, max_run_micros, max_steps)
    values ('shop', p_shop, p_kind, p_period, p_limit, p_max_run, p_steps)
    on conflict (scope_type, coalesce(shop_id, '00000000-0000-0000-0000-000000000000'::uuid), agent_kind, period)
    do update set limit_micros = excluded.limit_micros, max_run_micros = excluded.max_run_micros, max_steps = excluded.max_steps;
end
$$;

revoke all on function private.ai_admin_log(text, text, jsonb, text), private.admin_ai_switches(), private.admin_ai_set_switch(text, boolean, text),
  private.admin_ai_shop(uuid), private.admin_ai_set_hold(uuid, boolean, text), private.admin_ai_set_budget(uuid, text, text, bigint, bigint, integer, text) from public;
grant execute on function private.admin_ai_switches(), private.admin_ai_set_switch(text, boolean, text), private.admin_ai_shop(uuid),
  private.admin_ai_set_hold(uuid, boolean, text), private.admin_ai_set_budget(uuid, text, text, bigint, bigint, integer, text) to app_api;

-- Same owner and grants as before; one more reason to block.
create or replace function private.ai_is_blocked(p_shop uuid, p_agent_kind text, p_tool_key text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select case
    when p_agent_kind is null or p_agent_kind not in ('customer_chat', 'merchant_assistant', 'company_assistant', 'logistics_exception') then true
    when p_shop is not null and p_shop is distinct from private.current_shop_id() then true
    else exists (
      select 1 from public.ai_kill_switches k
      where k.state = 'blocked'
        and (k.agent_kind is null or k.agent_kind = p_agent_kind)
        and (k.tool_key is null or k.tool_key = p_tool_key)
        and (
          (k.scope_type = 'shop' and k.shop_id = p_shop)
          or (k.scope_type = 'platform' and (
                k.target = 'everything'
                or (k.target = 'all_shops' and p_shop is not null)
                or (k.target = 'platform' and p_shop is null)))
        )
    )
    or exists (select 1 from public.ai_staff_holds h where h.target_shop_id = p_shop)
  end
$$;
