-- Phase 252, migration 100: an owner lets our team look at the shop for a limited time. Forward-only. Staff only read.
-- No customer names, contacts, addresses or messages are returned.
create table public.support_access_grants (
  target_shop_id uuid primary key references public.shops (id) on delete cascade,
  expires_at timestamptz not null,
  set_by uuid references auth.users (id) on delete set null
);
create table public.support_access_log (
  id uuid primary key default gen_random_uuid(),
  target_shop_id uuid not null references public.shops (id) on delete cascade,
  action text not null check (action in ('grant', 'revoke', 'view')),
  reason text check (reason is null or char_length(reason) between 1 and 300),
  changed_by uuid references auth.users (id) on delete set null,
  changed_at timestamptz not null default clock_timestamp()
);
create index support_access_log_shop_idx on public.support_access_log (target_shop_id, changed_at desc);
alter table public.support_access_grants enable row level security;
alter table public.support_access_log enable row level security;
revoke all on public.support_access_grants, public.support_access_log from public, anon, authenticated, app_api, app_worker, app_platform_ai;

create function private.support_access_require(p_shop uuid)
returns void language plpgsql security definer stable set search_path = ''
as $$
begin
  if p_shop is null or p_shop is distinct from private.current_shop_id() or not exists (
    select 1 from public.memberships m join public.role_permissions rp on rp.role_id = m.role_id
    where m.shop_id = p_shop and m.user_id = private.current_user_id() and m.status = 'active' and rp.permission_key = 'privacy.manage') then
    raise exception 'privacy.manage is required' using errcode = '42501';
  end if;
end
$$;

create function private.support_access_state(p_shop uuid)
returns jsonb language plpgsql security definer stable set search_path = ''
as $$
begin
  perform private.support_access_require(p_shop);
  return jsonb_build_object(
    'active_until', (select g.expires_at from public.support_access_grants g where g.target_shop_id = p_shop and g.expires_at > clock_timestamp()),
    'log', coalesce((select jsonb_agg(jsonb_build_object('action', l.action, 'reason', l.reason, 'at', l.changed_at) order by l.changed_at desc)
      from (select * from public.support_access_log x where x.target_shop_id = p_shop order by x.changed_at desc limit 50) l), '[]'::jsonb));
end
$$;

-- 0 hours ends the access now.
create function private.support_access_set(p_shop uuid, p_hours integer)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform private.support_access_require(p_shop);
  if p_hours is null or p_hours not in (0, 1, 24, 72) then raise exception 'hours must be 0, 1, 24 or 72' using errcode = 'CD067'; end if;
  if p_hours = 0 then
    delete from public.support_access_grants where target_shop_id = p_shop;
  else
    insert into public.support_access_grants (target_shop_id, expires_at, set_by)
      values (p_shop, clock_timestamp() + make_interval(hours => p_hours), private.current_user_id())
      on conflict (target_shop_id) do update set expires_at = excluded.expires_at, set_by = excluded.set_by;
  end if;
  insert into public.support_access_log (target_shop_id, action, changed_by)
    values (p_shop, case when p_hours = 0 then 'revoke' else 'grant' end, private.current_user_id());
end
$$;

create function private.admin_support_view(p_shop uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'engineer', 'super_admin']);
  if p_reason is null or char_length(btrim(p_reason)) not between 1 and 300 then
    raise exception 'a reason of 1 to 300 characters is needed' using errcode = 'CD067';
  end if;
  if not exists (select 1 from public.support_access_grants g where g.target_shop_id = p_shop and g.expires_at > clock_timestamp()) then
    raise exception 'the shop has not allowed support access' using errcode = 'CD077';
  end if;
  insert into public.support_access_log (target_shop_id, action, reason, changed_by)
    values (p_shop, 'view', btrim(p_reason), private.current_user_id());
  return (select jsonb_build_object(
    'name', s.name, 'status', s.status, 'language', s.default_language, 'currency', s.default_currency, 'created_at', s.created_at,
    'channels', coalesce((select jsonb_agg(jsonb_build_object('provider', a.provider_key, 'status', a.status) order by a.provider_key)
      from public.integration_accounts a where a.shop_id = p_shop), '[]'::jsonb),
    'orders_30_days', coalesce((select jsonb_agg(jsonb_build_object('status', o.status, 'count', o.n) order by o.status)
      from (select status, count(*) as n from public.orders where shop_id = p_shop and created_at >= now() - interval '30 days' group by status) o), '[]'::jsonb),
    'dead_jobs', (select count(*) from private.outbox_events e where e.shop_id = p_shop and e.status = 'dead')
      + (select count(*) from private.webhook_events w where w.shop_id = p_shop and w.status = 'dead'),
    'ai_held', exists (select 1 from public.ai_staff_holds h where h.target_shop_id = p_shop))
    from public.shops s where s.id = p_shop);
end
$$;

revoke all on function private.support_access_require(uuid), private.support_access_state(uuid), private.support_access_set(uuid, integer), private.admin_support_view(uuid, text) from public;
grant execute on function private.support_access_state(uuid), private.support_access_set(uuid, integer), private.admin_support_view(uuid, text) to app_api;
