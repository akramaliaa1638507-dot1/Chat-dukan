-- Phase 270, migration 109: staff switch the platform Company AI agent on or off. It was seeded 'disabled' with no way to change it, so no
-- shared prompt could be checked (run reason 'no_agent'). Forward-only. The autonomy level is not touched.
create function private.admin_ai_platform_agent()
returns text language plpgsql security definer stable set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'finance', 'engineer', 'super_admin']);
  return (select a.status from public.ai_agents a where a.scope_type = 'platform' and a.kind = 'company_assistant');
end
$$;

create function private.admin_ai_set_platform_agent(p_active boolean, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_status text := case when p_active then 'active' else 'disabled' end;
begin
  perform private.platform_admin_require(array['engineer', 'super_admin']);
  if p_active is null then raise exception 'on or off is needed' using errcode = 'CD067'; end if;
  update public.ai_agents set status = v_status, config_version = config_version + 1 where scope_type = 'platform' and kind = 'company_assistant';
  if not found then raise exception 'not found' using errcode = 'CD071'; end if;
  perform private.ai_admin_log('switch', 'platform_agent', jsonb_build_object('status', v_status), p_reason);
end
$$;

revoke all on function private.admin_ai_platform_agent(), private.admin_ai_set_platform_agent(boolean, text) from public;
grant execute on function private.admin_ai_platform_agent(), private.admin_ai_set_platform_agent(boolean, text) to app_api;
