-- Phase 21, migration 19: website live chat widget. Forward-only. Written without a database: NOT run.
-- Same shape as migration 14 (public catalog link page). One new column and two functions, NO new table:
--   * shops.web_chat_enabled   the switch, off by default
--   * private.set_web_chat_enabled   turns the widget on or off (app_api has no UPDATE on shops, so a definer function does it)
--   * private.public_web_chat_shop   the one lookup the PUBLIC chat routes use: slug -> shop id, name, language, only for an active
--                                    shop whose widget is on
-- A visitor is NOT stored when the widget opens. The first message creates a customer and a channel identity (channel `web_chat`,
-- external id = the visitor id inside a signed token) through the same door as every other channel (recordInbound).

alter table public.shops add column web_chat_enabled boolean not null default false;

create function private.set_web_chat_enabled(p_shop uuid, p_enabled boolean) returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_status text;
  v_before boolean;
begin
  if p_shop is null or p_enabled is null or p_shop is distinct from private.current_shop_id() or private.current_user_id() is null then
    raise exception 'web chat request does not match the request context' using errcode = '42501';
  end if;
  if private.current_actor_type() <> 'user' then
    raise exception 'only a human-authenticated request may change the website chat' using errcode = 'CD020';
  end if;
  if not exists (
    select 1
    from public.memberships m
    join public.role_permissions rp on rp.role_id = m.role_id
    where m.shop_id = p_shop and m.user_id = private.current_user_id() and m.status = 'active' and rp.permission_key = 'integrations.manage'
  ) then
    raise exception 'integrations.manage is required' using errcode = '42501';
  end if;
  select s.status, s.web_chat_enabled into v_status, v_before from public.shops s where s.id = p_shop for update;
  if v_status is null then
    raise exception 'web chat request does not match the request context' using errcode = '42501';
  end if;
  -- Turning it OFF is always allowed (also for a suspended shop). Turning it ON needs an active shop.
  if p_enabled and v_status <> 'active' then
    raise exception 'the website chat can only be turned on for an active shop (status %)', v_status using errcode = 'CD042';
  end if;
  if v_before is distinct from p_enabled then
    update public.shops set web_chat_enabled = p_enabled where id = p_shop;
  end if;
  return v_before;
end
$$;

revoke all on function private.set_web_chat_enabled(uuid, boolean) from public;
grant execute on function private.set_web_chat_enabled(uuid, boolean) to app_api;

-- Only what the widget needs: the shop id (for the backend only, never sent to the visitor), the name and the language.
create function private.public_web_chat_shop(p_slug text) returns table (shop_id uuid, name text, language text)
language sql stable security definer
set search_path = ''
as $$
  select s.id, s.name, s.default_language
  from public.shops s
  where p_slug ~ '^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$'
    and s.slug = p_slug
    and s.web_chat_enabled
    and s.status = 'active'
$$;

revoke all on function private.public_web_chat_shop(text) from public;
grant execute on function private.public_web_chat_shop(text) to app_api;
