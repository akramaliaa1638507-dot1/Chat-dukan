-- Phase 179, migration 68: the agent kind `logistics_exception` (old phase 40B, docs/16).
-- A SHOP agent: the existing "kind matches scope" constraints already refuse it in platform scope.
-- No agent, budget, grant, route or prompt row is created, so nothing can run yet (fail closed).
-- Constraints are dropped by name WITHOUT "if exists": a wrong name must stop the migration.

alter table public.ai_agents drop constraint ai_agents_kind_check;
alter table public.ai_agents add constraint ai_agents_kind_check check (kind in ('customer_chat', 'merchant_assistant', 'company_assistant', 'logistics_exception'));

alter table public.ai_budgets drop constraint ai_budgets_agent_kind_check;
alter table public.ai_budgets add constraint ai_budgets_agent_kind_check check (agent_kind in ('customer_chat', 'merchant_assistant', 'company_assistant', 'logistics_exception'));

alter table public.ai_kill_switches drop constraint ai_kill_switches_agent_kind_check;
alter table public.ai_kill_switches add constraint ai_kill_switches_agent_kind_check check (agent_kind in ('customer_chat', 'merchant_assistant', 'company_assistant', 'logistics_exception'));

alter table public.ai_runs drop constraint ai_runs_agent_kind_check;
alter table public.ai_runs add constraint ai_runs_agent_kind_check check (agent_kind in ('customer_chat', 'merchant_assistant', 'company_assistant', 'logistics_exception'));

alter table public.prompt_versions drop constraint prompt_versions_agent_kind_check;
alter table public.prompt_versions add constraint prompt_versions_agent_kind_check check (agent_kind in ('customer_chat', 'merchant_assistant', 'company_assistant', 'logistics_exception'));

alter table public.ai_agent_runs drop constraint ai_agent_runs_agent_kind_check;
alter table public.ai_agent_runs add constraint ai_agent_runs_agent_kind_check check (agent_kind in ('customer_chat', 'merchant_assistant', 'company_assistant', 'logistics_exception'));

alter table public.ai_routes drop constraint ai_routes_allowed_kinds_check;
alter table public.ai_routes add constraint ai_routes_allowed_kinds_check check (allowed_kinds <@ array['customer_chat', 'merchant_assistant', 'company_assistant', 'logistics_exception']::text[]);

-- Both functions keep their owner and grants; only the list of known kinds grows.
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
  end
$$;

create or replace function private.ai_get_active_prompts(p_shop uuid, p_task text, p_kind text) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select case
    when p_kind is null or p_kind not in ('customer_chat', 'merchant_assistant', 'company_assistant', 'logistics_exception') then null
    when p_shop is not null and p_shop is distinct from private.current_shop_id() then null
    when (p_kind = 'company_assistant') <> (p_shop is null) then null
    else jsonb_build_object(
      'shared', (
        select jsonb_build_object('id', v.id, 'version', v.version, 'content', v.content, 'content_hash', v.content_hash, 'output_schema_key', v.output_schema_key)
        from public.prompt_versions v
        where v.scope_type = 'platform' and v.task = p_task and v.agent_kind = p_kind and v.status = 'active'
      ),
      'shop', (
        select jsonb_build_object('id', v.id, 'version', v.version, 'content', v.content, 'content_hash', v.content_hash, 'output_schema_key', v.output_schema_key)
        from public.prompt_versions v
        where p_shop is not null and v.scope_type = 'shop' and v.shop_id = p_shop and v.task = p_task and v.agent_kind = p_kind and v.status = 'active'
      )
    )
  end
$$;
