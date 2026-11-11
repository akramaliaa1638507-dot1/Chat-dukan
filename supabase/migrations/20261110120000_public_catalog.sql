-- Phase 16, migration 14: public catalog link page (docs/01 section 28).
-- Forward-only. Written without a database: NOT applied, NOT run (owner testing policy).
--
-- NO new table. The switch is the column that has existed since migration 3: shops.catalog_enabled (default false).
-- A shop is therefore PRIVATE until a person with catalog.write turns the page on, and it can only be turned on for an
-- active shop. What this migration adds are two narrow functions, because the two things the page needs cannot be done
-- with the table grants the backend roles have today:
--
--  1. private.set_catalog_enabled  turns the page on or off. app_api has no UPDATE on shops (migration 3), so this is the
--     one controlled way, same shape as private.update_shop_basics (migration 9): the shop of the transaction, a real active
--     member who holds catalog.write, and a human actor (an AI agent can never publish a shop's prices).
--  2. private.public_catalog_shop  answers "which shop is behind this public link?" for a request that has NO signed-in
--     person. The shops policy for app_api needs a membership, so a visitor could not read shops at all; this function is the
--     deliberate, narrow exception (a third cross-shop read after private.list_stale_credentials and private.list_shop_ids,
--     brief items 54 and 77). It takes ONE slug, returns ONE row at most, and only for a shop that is active and has the page
--     turned on. An unknown slug, a shop with the page off and a suspended shop all return no row: the caller cannot tell them apart.
--
-- The products themselves are read afterwards by the normal backend role under row level security, in a transaction whose
-- shop id is the one this function returned (never a value from the client).

-- ================================================================ 1. private.set_catalog_enabled

-- Returns the PREVIOUS value, so the service can write an audit entry only when something really changed.
create function private.set_catalog_enabled(p_shop uuid, p_enabled boolean) returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_status text;
  v_before boolean;
begin
  if p_shop is null or p_enabled is null or p_shop is distinct from private.current_shop_id() or private.current_user_id() is null then
    raise exception 'catalog page request does not match the request context' using errcode = '42501';
  end if;
  if private.current_actor_type() <> 'user' then
    raise exception 'only a human-authenticated request may change the catalog page' using errcode = 'CD020';
  end if;
  if not exists (
    select 1
    from public.memberships m
    join public.role_permissions rp on rp.role_id = m.role_id
    where m.shop_id = p_shop and m.user_id = private.current_user_id() and m.status = 'active' and rp.permission_key = 'catalog.write'
  ) then
    raise exception 'catalog.write is required' using errcode = '42501';
  end if;
  select s.status, s.catalog_enabled into v_status, v_before from public.shops s where s.id = p_shop for update;
  if v_status is null then
    raise exception 'catalog page request does not match the request context' using errcode = '42501';
  end if;
  -- Turning the page OFF is always allowed (also for a suspended shop). Turning it ON needs an active shop.
  if p_enabled and v_status <> 'active' then
    raise exception 'the catalog page can only be turned on for an active shop (status %)', v_status using errcode = 'CD042';
  end if;
  if v_before is distinct from p_enabled then
    update public.shops set catalog_enabled = p_enabled where id = p_shop;
  end if;
  return v_before;
end
$$;

revoke all on function private.set_catalog_enabled(uuid, boolean) from public;
grant execute on function private.set_catalog_enabled(uuid, boolean) to app_api;

-- ================================================================ 2. private.public_catalog_shop

-- Only what the public page needs about the shop: its id (for the backend only, never sent to the visitor), its name, the
-- currency of its prices and the language of the page. No owner, no country, no timezone, no email, no status.
create function private.public_catalog_shop(p_slug text) returns table (shop_id uuid, name text, currency text, language text)
language sql stable security definer
set search_path = ''
as $$
  select s.id, s.name, s.default_currency::text, s.default_language
  from public.shops s
  where p_slug ~ '^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$'
    and s.slug = p_slug
    and s.catalog_enabled
    and s.status = 'active'
$$;

-- app_api only: no anon, no authenticated (the public page goes through our API, never straight to the database), no worker.
revoke all on function private.public_catalog_shop(text) from public;
grant execute on function private.public_catalog_shop(text) to app_api;
