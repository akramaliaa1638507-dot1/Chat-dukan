-- Phase 250, migration 98: platform staff suspend and enable a shop. Forward-only.
-- The effect of 'suspended' already exists: members get 403, worker jobs are dropped (migration of phase 163), public pages answer 404.
-- Read: support, finance, engineer, super_admin. Change: super_admin.
create table public.shop_suspensions (
  target_shop_id uuid primary key references public.shops (id) on delete cascade,
  previous_status text not null check (previous_status in ('onboarding', 'active')),
  reason text not null check (char_length(reason) between 1 and 300),
  set_by uuid references auth.users (id) on delete set null,
  set_at timestamptz not null default clock_timestamp()
);
create table public.shop_suspension_changes (
  id uuid primary key default gen_random_uuid(),
  target_shop_id uuid not null references public.shops (id) on delete cascade,
  suspended boolean not null,
  reason text not null check (char_length(reason) between 1 and 300),
  changed_by uuid references auth.users (id) on delete set null,
  changed_at timestamptz not null default clock_timestamp()
);
alter table public.shop_suspensions enable row level security;
alter table public.shop_suspension_changes enable row level security;
revoke all on public.shop_suspensions, public.shop_suspension_changes from public, anon, authenticated, app_api, app_worker, app_platform_ai;

create function private.admin_shop_state(p_shop uuid)
returns jsonb language plpgsql security definer stable set search_path = ''
as $$
declare v_status text;
begin
  perform private.platform_admin_require(array['support', 'finance', 'engineer', 'super_admin']);
  select s.status into v_status from public.shops s where s.id = p_shop;
  if not found then raise exception 'no such shop' using errcode = 'CD071'; end if;
  return jsonb_build_object('status', v_status,
    'suspension', (select jsonb_build_object('reason', x.reason, 'set_at', x.set_at) from public.shop_suspensions x where x.target_shop_id = p_shop));
end
$$;

create function private.admin_set_shop_suspended(p_shop uuid, p_suspended boolean, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_status text;
begin
  perform private.platform_admin_require(array['super_admin']);
  if p_reason is null or char_length(btrim(p_reason)) not between 1 and 300 then
    raise exception 'a reason of 1 to 300 characters is needed' using errcode = 'CD067';
  end if;
  select s.status into v_status from public.shops s where s.id = p_shop for update;
  if not found then raise exception 'no such shop' using errcode = 'CD071'; end if;
  if v_status = 'closed' then raise exception 'the shop is closed' using errcode = 'CD074'; end if;
  if p_suspended = (v_status = 'suspended') then return; end if;
  if p_suspended then
    insert into public.shop_suspensions (target_shop_id, previous_status, reason, set_by)
      values (p_shop, v_status, btrim(p_reason), private.current_user_id())
      on conflict (target_shop_id) do update set previous_status = excluded.previous_status, reason = excluded.reason, set_by = excluded.set_by, set_at = clock_timestamp();
    update public.shops set status = 'suspended' where id = p_shop;
  else
    update public.shops set status = coalesce((select x.previous_status from public.shop_suspensions x where x.target_shop_id = p_shop), 'active') where id = p_shop;
    delete from public.shop_suspensions where target_shop_id = p_shop;
  end if;
  insert into public.shop_suspension_changes (target_shop_id, suspended, reason, changed_by)
    values (p_shop, p_suspended, btrim(p_reason), private.current_user_id());
end
$$;

revoke all on function private.admin_shop_state(uuid), private.admin_set_shop_suspended(uuid, boolean, text) from public;
grant execute on function private.admin_shop_state(uuid), private.admin_set_shop_suspended(uuid, boolean, text) to app_api;
