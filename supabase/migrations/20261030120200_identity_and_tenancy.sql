-- Phase 4B, migration 3: profiles, shops, roles, permissions per role, memberships, row level security.
-- Reviewed by reading only: NOT run against a real database yet.
--
-- Deviation from docs/03 section 5 item 2: RLS is ENABLED but not FORCED on these tables.
-- Reason: private.create_shop() is a SECURITY DEFINER function owned by the migration role and must
-- write to shops and memberships in one step (the first membership cannot exist before the shop).
-- The table owner bypasses RLS only when it is not forced. app_api, app_worker, authenticated and anon
-- are never owners, so all of them stay fully subject to the policies.

-- ---------------------------------------------------------------- tables

create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (display_name is null or char_length(btrim(display_name)) between 1 and 80),
  locale text references public.languages (code),
  -- Only our admin tooling may set 'disabled'. The API checks it on every request.
  status text not null default 'active' check (status in ('active', 'disabled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.shops (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 80),
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$'),
  business_country char(2) not null references public.countries (code),
  default_language text not null references public.languages (code),
  default_currency char(3) not null references public.currencies (code),
  timezone text not null check (char_length(timezone) between 3 and 64),
  status text not null default 'onboarding' check (status in ('onboarding', 'active', 'suspended', 'closed')),
  catalog_enabled boolean not null default false,
  created_by uuid references public.profiles (user_id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shops_slug_key unique (slug)
);

create table public.roles (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid references public.shops (id) on delete cascade,
  key text not null check (key ~ '^[a-z][a-z0-9_]{1,31}$'),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  is_system boolean not null default false,
  created_at timestamptz not null default now(),
  -- System roles belong to nobody; custom roles belong to one shop.
  constraint roles_system_has_no_shop check (is_system = (shop_id is null))
);
create unique index roles_system_key_idx on public.roles (key) where shop_id is null;
create unique index roles_shop_key_idx on public.roles (shop_id, key) where shop_id is not null;

create table public.role_permissions (
  role_id uuid not null references public.roles (id) on delete cascade,
  permission_key text not null references public.permissions (key),
  primary key (role_id, permission_key)
);

create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  user_id uuid not null references public.profiles (user_id) on delete cascade,
  role_id uuid not null references public.roles (id),
  status text not null default 'active' check (status in ('invited', 'active', 'removed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint memberships_shop_user_key unique (shop_id, user_id)
);
create index memberships_user_idx on public.memberships (user_id);

create trigger profiles_updated_at before update on public.profiles
  for each row execute function private.set_updated_at();
create trigger shops_updated_at before update on public.shops
  for each row execute function private.set_updated_at();
create trigger memberships_updated_at before update on public.memberships
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------- system roles (data, not code)

insert into public.roles (key, name, is_system) values
  ('owner', 'Owner', true),
  ('admin', 'Admin', true),
  ('staff', 'Staff', true),
  ('rider', 'Rider', true);

-- owner: every permission
insert into public.role_permissions (role_id, permission_key)
select r.id, p.key from public.roles r cross join public.permissions p
where r.key = 'owner' and r.shop_id is null;

-- admin: everything except billing.manage (assumption: "billing ownership" = billing.manage; owner changes are a role check, not a permission)
insert into public.role_permissions (role_id, permission_key)
select r.id, p.key from public.roles r cross join public.permissions p
where r.key = 'admin' and r.shop_id is null and p.key <> 'billing.manage';

-- staff: conversations, orders read and create, catalog read (+ shop.read so a member can open the shop)
insert into public.role_permissions (role_id, permission_key)
select r.id, p.key from public.roles r cross join public.permissions p
where r.key = 'staff' and r.shop_id is null
  and p.key in ('shop.read', 'conversations.read', 'messages.send', 'orders.read', 'orders.create', 'catalog.read');

-- rider: own deliveries only. "Only assigned deliveries" is enforced when deliveries exist (phase 39).
insert into public.role_permissions (role_id, permission_key)
select r.id, p.key from public.roles r cross join public.permissions p
where r.key = 'rider' and r.shop_id is null
  and p.key in ('shop.read', 'delivery.read', 'delivery.update');

-- ---------------------------------------------------------------- integrity triggers

-- A membership may use a system role or a role of the same shop, never a role of another shop.
create function private.check_membership_role() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_role_shop uuid;
begin
  select shop_id into v_role_shop from public.roles where id = new.role_id;
  if v_role_shop is not null and v_role_shop <> new.shop_id then
    raise exception 'role belongs to another shop' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger memberships_check_role before insert or update of role_id, shop_id on public.memberships
  for each row execute function private.check_membership_role();

-- A shop can never be left without an active owner (docs/03 section 2 item 6).
create function private.protect_last_owner() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_was_owner boolean;
  v_still_owner boolean := false;
begin
  select old.status = 'active'
    and exists (select 1 from public.roles r where r.id = old.role_id and r.key = 'owner' and r.shop_id is null)
    into v_was_owner;

  if tg_op = 'UPDATE' then
    select new.status = 'active'
      and exists (select 1 from public.roles r where r.id = new.role_id and r.key = 'owner' and r.shop_id is null)
      into v_still_owner;
  end if;

  if v_was_owner and not v_still_owner then
    -- Deleting the whole shop cascades here: the shop row is already gone, so let it pass.
    if exists (select 1 from public.shops s where s.id = old.shop_id)
       and not exists (
         select 1
         from public.memberships m
         join public.roles r on r.id = m.role_id
         where m.shop_id = old.shop_id
           and m.id <> old.id
           and m.status = 'active'
           and r.key = 'owner' and r.shop_id is null
       ) then
      raise exception 'a shop must keep at least one active owner' using errcode = 'CD003';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end
$$;
create trigger memberships_protect_last_owner before update or delete on public.memberships
  for each row execute function private.protect_last_owner();

-- ---------------------------------------------------------------- helper functions for client (Supabase) policies

create function private.is_member(p_shop uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships m
    where m.shop_id = p_shop and m.user_id = auth.uid() and m.status = 'active'
  )
$$;

create function private.has_permission(p_shop uuid, p_permission text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships m
    join public.role_permissions rp on rp.role_id = m.role_id
    where m.shop_id = p_shop and m.user_id = auth.uid() and m.status = 'active'
      and rp.permission_key = p_permission
  )
$$;

revoke all on function private.is_member(uuid) from public;
revoke all on function private.has_permission(uuid, text) from public;
grant usage on schema private to authenticated; -- needed to call the policy helpers below; no table lives in private yet that clients could read
grant execute on function private.is_member(uuid) to authenticated;
grant execute on function private.has_permission(uuid, text) to authenticated;

-- ---------------------------------------------------------------- create a shop (the only way a shop is born)

-- Runs as the migration role so it can write the shop and its first (owner) membership in one transaction.
-- It trusts nothing: the user id must equal the id the API put in app.user_id for this transaction.
create function private.create_shop(
  p_user_id uuid,
  p_name text,
  p_slug text,
  p_country text,
  p_language text,
  p_currency text,
  p_timezone text
) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_shop uuid;
  v_owner_role uuid;
  v_owned integer;
begin
  if p_user_id is null or p_user_id is distinct from private.current_user_id() then
    raise exception 'user does not match the request context' using errcode = '42501';
  end if;

  if not exists (select 1 from public.profiles where user_id = p_user_id and status = 'active') then
    raise exception 'account is not active' using errcode = 'CD001';
  end if;

  select r.id into v_owner_role from public.roles r where r.key = 'owner' and r.shop_id is null;

  select count(*) into v_owned
  from public.memberships m
  where m.user_id = p_user_id and m.status = 'active' and m.role_id = v_owner_role;
  if v_owned >= 5 then
    raise exception 'shop limit reached' using errcode = 'CD002';
  end if;

  insert into public.shops (name, slug, business_country, default_language, default_currency, timezone, created_by)
  values (btrim(p_name), p_slug, p_country, p_language, p_currency, p_timezone, p_user_id)
  returning id into v_shop;

  insert into public.memberships (shop_id, user_id, role_id) values (v_shop, p_user_id, v_owner_role);
  return v_shop;
end
$$;

revoke all on function private.create_shop(uuid, text, text, text, text, text, text) from public;
grant execute on function private.create_shop(uuid, text, text, text, text, text, text) to app_api;

-- ---------------------------------------------------------------- row level security

alter table public.profiles enable row level security;
alter table public.shops enable row level security;
alter table public.roles enable row level security;
alter table public.role_permissions enable row level security;
alter table public.memberships enable row level security;

revoke all on public.profiles, public.shops, public.roles, public.role_permissions, public.memberships
  from public, anon, authenticated, app_api, app_worker;

-- Client roles (Supabase clients): read only. All writes go through the API.
grant select on public.profiles, public.shops, public.roles, public.role_permissions, public.memberships to authenticated;

create policy profiles_client_read on public.profiles for select to authenticated
  using (user_id = auth.uid());

create policy shops_client_read on public.shops for select to authenticated
  using (private.is_member(id) and private.has_permission(id, 'shop.read'));

create policy memberships_client_read on public.memberships for select to authenticated
  using (user_id = auth.uid() or (private.is_member(shop_id) and private.has_permission(shop_id, 'members.manage')));

create policy roles_client_read on public.roles for select to authenticated
  using (shop_id is null or private.is_member(shop_id));

create policy role_permissions_client_read on public.role_permissions for select to authenticated
  using (exists (select 1 from public.roles r where r.id = role_permissions.role_id));

-- Backend role app_api: the user and shop come from the transaction settings, never from the request body.
-- Profiles: own row only. The API may create it and change display name and language. It can never change status.
grant select, insert on public.profiles to app_api;
grant update (display_name, locale) on public.profiles to app_api;

create policy profiles_api_select on public.profiles for select to app_api
  using (user_id = private.current_user_id());
create policy profiles_api_insert on public.profiles for insert to app_api
  with check (user_id = private.current_user_id() and status = 'active');
create policy profiles_api_update on public.profiles for update to app_api
  using (user_id = private.current_user_id())
  with check (user_id = private.current_user_id());

-- Shops: only shops where the caller has an active membership. No insert (use private.create_shop), no update yet.
grant select on public.shops to app_api;
create policy shops_api_select on public.shops for select to app_api
  using (exists (
    select 1 from public.memberships m
    where m.shop_id = shops.id and m.user_id = private.current_user_id() and m.status = 'active'
  ));

-- Memberships: the caller's own rows, plus all rows of the shop the transaction is scoped to.
grant select on public.memberships to app_api;
create policy memberships_api_select on public.memberships for select to app_api
  using (user_id = private.current_user_id() or shop_id = private.current_shop_id());

-- Roles and their permissions: system roles, and roles of shops where the caller is an active member.
-- No insert or update in phase 4B: custom roles arrive with the role-management phase.
grant select on public.roles, public.role_permissions to app_api;
create policy roles_api_select on public.roles for select to app_api
  using (
    shop_id is null
    or exists (
      select 1 from public.memberships m
      where m.shop_id = roles.shop_id and m.user_id = private.current_user_id() and m.status = 'active'
    )
  );
create policy role_permissions_api_select on public.role_permissions for select to app_api
  using (exists (select 1 from public.roles r where r.id = role_permissions.role_id));

-- app_worker gets nothing on these tables yet. Jobs get their own grants in the phase that needs them.
