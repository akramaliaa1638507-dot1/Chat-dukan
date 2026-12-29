-- Phase 248, migration 96: a budget set by staff is a ceiling for the shop owner, and the owner can see that staff stopped the AI.
-- Forward-only. app_api has no update grant on the staff_* columns, so only the staff functions can change them.
alter table public.ai_budgets
  add column staff_limit_micros bigint,
  add column staff_max_run_micros bigint,
  add column staff_max_steps smallint;

-- The owner may lower a budget, never raise it above what staff set.
create function private.ai_budgets_staff_ceiling()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.limit_micros > new.staff_limit_micros or new.max_run_micros > new.staff_max_run_micros or new.max_steps > new.staff_max_steps then
    raise exception 'above the limit set by the platform' using errcode = 'CD073';
  end if;
  return new;
end
$$;
create trigger ai_budgets_staff_ceiling before update on public.ai_budgets
  for each row execute function private.ai_budgets_staff_ceiling();

create or replace function private.admin_ai_shop(p_shop uuid)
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
        'max_run_micros', b.max_run_micros, 'max_steps', b.max_steps, 'locked', b.staff_limit_micros is not null) order by b.agent_kind, b.period)
      from public.ai_budgets b where b.scope_type = 'shop' and b.shop_id = p_shop), '[]'::jsonb));
end
$$;

create or replace function private.admin_ai_set_budget(p_shop uuid, p_kind text, p_period text, p_limit bigint, p_max_run bigint, p_steps integer, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['finance', 'super_admin']);
  if not exists (select 1 from public.shops where id = p_shop) then raise exception 'no such shop' using errcode = 'CD071'; end if;
  perform private.ai_admin_log('budget', p_shop::text, jsonb_build_object('agent_kind', p_kind, 'period', p_period, 'limit_micros', p_limit, 'max_run_micros', p_max_run, 'max_steps', p_steps), p_reason);
  insert into public.ai_budgets (scope_type, shop_id, agent_kind, period, limit_micros, max_run_micros, max_steps, staff_limit_micros, staff_max_run_micros, staff_max_steps)
    values ('shop', p_shop, p_kind, p_period, p_limit, p_max_run, p_steps, p_limit, p_max_run, p_steps)
    on conflict (scope_type, coalesce(shop_id, '00000000-0000-0000-0000-000000000000'::uuid), agent_kind, period)
    do update set limit_micros = excluded.limit_micros, max_run_micros = excluded.max_run_micros, max_steps = excluded.max_steps,
      staff_limit_micros = excluded.staff_limit_micros, staff_max_run_micros = excluded.staff_max_run_micros, staff_max_steps = excluded.staff_max_steps;
end
$$;

create function private.admin_ai_release_budget(p_shop uuid, p_kind text, p_period text, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['finance', 'super_admin']);
  perform private.ai_admin_log('budget', p_shop::text, jsonb_build_object('agent_kind', p_kind, 'period', p_period, 'released', true), p_reason);
  update public.ai_budgets set staff_limit_micros = null, staff_max_run_micros = null, staff_max_steps = null
    where scope_type = 'shop' and shop_id = p_shop and agent_kind = p_kind and period = p_period;
  if not found then raise exception 'no such budget' using errcode = 'CD071'; end if;
end
$$;

-- Yes or no only, for the shop in the transaction. The staff reason stays with staff.
create function private.ai_stopped_by_staff(p_shop uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select p_shop = private.current_shop_id() and (
    exists (select 1 from public.ai_staff_holds h where h.target_shop_id = p_shop)
    or exists (select 1 from public.ai_kill_switches k where k.scope_type = 'platform' and k.state = 'blocked'
      and k.target in ('everything', 'all_shops') and k.agent_kind is null and k.tool_key is null))
$$;

revoke all on function private.ai_budgets_staff_ceiling(), private.admin_ai_release_budget(uuid, text, text, text), private.ai_stopped_by_staff(uuid) from public;
grant execute on function private.admin_ai_release_budget(uuid, text, text, text), private.ai_stopped_by_staff(uuid) to app_api;
