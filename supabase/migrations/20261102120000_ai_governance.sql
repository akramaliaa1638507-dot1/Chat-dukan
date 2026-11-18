-- Phase 8A, migration 6: AI governance foundation (docs/05 sections 4, 5, 6, 12, 13; docs/01 section 17).
-- Forward-only. Written without a database: NOT run against a real database yet.
--
-- Trimmed after the 8A review (docs/05 section 7): only what every later AI phase depends on.
--   1. role app_platform_ai (no privilege on any table) and the empty schemas platform_ops, platform_agg
--   2. permissions ai.use and ai.approve (platform permissions are NOT database rows, see shared/src/ai.ts)
--   3. private.admin_users (minimal, closed to every backend role)
--   4. ai_agents, ai_tool_grants, ai_budgets, ai_kill_switches, and the function private.ai_is_blocked
--   5. the rule that an agent can never change them: triggers that demand a human actor
-- No model calls, no routes, no screens. Other AI tables arrive with the phase that first uses them.

-- ---------------------------------------------------------------- 1. platform role and schemas

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_platform_ai') then
    create role app_platform_ai nologin noinherit nobypassrls;
  end if;
end
$$;
grant app_platform_ai to current_user;

-- Empty for now. Views for the Company AI are created in phase 33D (class A data only, docs/05 section 9).
create schema if not exists platform_ops;
create schema if not exists platform_agg;
revoke all on schema platform_ops, platform_agg from public;
grant usage on schema platform_ops, platform_agg to app_platform_ai;
-- app_platform_ai gets NO usage on private and NO grant on any table of public or private (tested).

-- ---------------------------------------------------------------- 2. permissions

insert into public.permissions (key, description) values
  ('ai.use', 'Use the AI assistant'),
  ('ai.approve', 'Approve or reject actions proposed by the AI assistant');

-- owner and admin get both (admin already has everything except billing.manage). Staff and rider get none:
-- an owner can grant them later through custom roles.
insert into public.role_permissions (role_id, permission_key)
select r.id, p.key from public.roles r cross join public.permissions p
where r.key in ('owner', 'admin') and r.shop_id is null and p.key in ('ai.use', 'ai.approve');

-- ---------------------------------------------------------------- 3. who is acting

-- Set by the backend at the start of every transaction (backend/src/db/pool.ts), transaction local:
--   'user'   a signed-in human through a human-authenticated route
--   'system' a background job
--   'ai'     an agent run (set by the agent runtime, phase 33A)
-- Missing or empty gives 'none'. Protected tables accept only the values their trigger lists, so a missing value fails closed.
-- Honest limit: this is a safety net against bugs and against an agent path that forgets to say what it is. The
-- database cannot prove the backend told the truth; the real protections are the grants and the code paths.
create or replace function private.current_actor_type() returns text
language sql stable
set search_path = ''
as $$ select coalesce(nullif(current_setting('app.actor_type', true), ''), 'none') $$;

revoke all on function private.current_actor_type() from public;
grant execute on function private.current_actor_type() to app_api, app_worker;

-- ---------------------------------------------------------------- 4. private.admin_users

-- Our staff. Not in memberships (docs/01 section 4). Minimal version: the admin panel, its roles and MFA
-- enforcement come in phases 51 and 52. Closed to every backend role: nobody but the table owner can read or write it.
create table private.admin_users (
  user_id uuid primary key references auth.users (id) on delete restrict,
  role text not null check (role in ('support', 'finance', 'engineer', 'super_admin')),
  mfa_enrolled boolean not null default false,
  status text not null default 'active' check (status in ('active', 'disabled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger admin_users_updated_at before update on private.admin_users
  for each row execute function private.set_updated_at();
alter table private.admin_users enable row level security;
revoke all on private.admin_users from public, anon, authenticated, app_api, app_worker, app_platform_ai;

-- ---------------------------------------------------------------- 5. ai_agents

create table public.ai_agents (
  id uuid primary key default gen_random_uuid(),
  scope_type text not null check (scope_type in ('shop', 'platform')),
  shop_id uuid references public.shops (id) on delete cascade,
  kind text not null check (kind in ('customer_chat', 'merchant_assistant', 'company_assistant')),
  status text not null default 'disabled' check (status in ('active', 'paused', 'disabled')),
  -- 0 read_only, 1 draft, 2 bounded, 3 approval (docs/05 section 5). New merchants start at 1.
  autonomy_level smallint not null default 1 check (autonomy_level between 0 and 3),
  config_version integer not null default 1 check (config_version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ai_agents_scope_has_shop check ((scope_type = 'shop') = (shop_id is not null)),
  constraint ai_agents_kind_matches_scope check ((kind = 'company_assistant') = (scope_type = 'platform')),
  constraint ai_agents_shop_kind_key unique (shop_id, kind)
);
create unique index ai_agents_platform_kind_key on public.ai_agents (kind) where scope_type = 'platform';

-- The platform agent exists from the start, switched off and read-only (docs/05 section 4.1). Inserted BEFORE the
-- guard triggers exist, as the migration owner.
insert into public.ai_agents (scope_type, shop_id, kind, status, autonomy_level)
values ('platform', null, 'company_assistant', 'disabled', 0);

-- ---------------------------------------------------------------- ai_tool_grants

create table public.ai_tool_grants (
  agent_id uuid not null references public.ai_agents (id) on delete cascade,
  tool_key text not null check (char_length(tool_key) <= 80 and tool_key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  -- Copied from the agent and checked by a trigger, so row policies need no join (same pattern as every tenant table).
  scope_type text not null check (scope_type in ('shop', 'platform')),
  shop_id uuid references public.shops (id) on delete cascade,
  enabled boolean not null default false,
  -- Limits for bounded_write tools (docs/05 section 8). The executor reads them; names are validated in code.
  limits jsonb not null default '{}'::jsonb check (jsonb_typeof(limits) = 'object' and pg_column_size(limits) <= 4096),
  granted_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (agent_id, tool_key),
  constraint ai_tool_grants_scope_has_shop check ((scope_type = 'shop') = (shop_id is not null))
);
create index ai_tool_grants_shop_idx on public.ai_tool_grants (shop_id);

-- ---------------------------------------------------------------- ai_budgets

create table public.ai_budgets (
  id uuid primary key default gen_random_uuid(),
  scope_type text not null check (scope_type in ('shop', 'platform')),
  shop_id uuid references public.shops (id) on delete cascade,
  agent_kind text not null check (agent_kind in ('customer_chat', 'merchant_assistant', 'company_assistant')),
  period text not null check (period in ('day', 'month')),
  -- Millionths of the billing currency unit (docs/05 section 13). The currency of a budget is the shop's.
  limit_micros bigint not null check (limit_micros >= 0),
  max_run_micros bigint not null check (max_run_micros >= 0),
  max_steps smallint not null check (max_steps between 1 and 50),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ai_budgets_scope_has_shop check ((scope_type = 'shop') = (shop_id is not null)),
  constraint ai_budgets_kind_matches_scope check ((agent_kind = 'company_assistant') = (scope_type = 'platform')),
  constraint ai_budgets_run_within_period check (max_run_micros <= limit_micros)
);
create unique index ai_budgets_key on public.ai_budgets (scope_type, coalesce(shop_id, '00000000-0000-0000-0000-000000000000'::uuid), agent_kind, period);

-- ---------------------------------------------------------------- ai_kill_switches

-- Levels (docs/05 section 13 item 4): one shop (scope_type 'shop'), all shops, the platform agents, everything
-- (scope_type 'platform' with a target), optionally narrowed to one agent kind and one tool.
-- A switch blocks while its state is 'blocked'. Any matching switch blocks (private.ai_is_blocked).
create table public.ai_kill_switches (
  id uuid primary key default gen_random_uuid(),
  scope_type text not null check (scope_type in ('shop', 'platform')),
  shop_id uuid references public.shops (id) on delete cascade,
  target text check (target in ('everything', 'all_shops', 'platform')),
  agent_kind text check (agent_kind in ('customer_chat', 'merchant_assistant', 'company_assistant')),
  tool_key text check (tool_key is null or (char_length(tool_key) <= 80 and tool_key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$')),
  state text not null default 'blocked' check (state in ('blocked', 'released')),
  reason text not null check (char_length(reason) between 1 and 500),
  set_by uuid,
  set_at timestamptz not null default now(),
  constraint ai_kill_switches_shape check (
    (scope_type = 'shop' and shop_id is not null and target is null)
    or (scope_type = 'platform' and shop_id is null and target is not null)
  )
);
create unique index ai_kill_switches_key on public.ai_kill_switches (
  scope_type, coalesce(shop_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(target, ''), coalesce(agent_kind, ''), coalesce(tool_key, '')
);

-- ---------------------------------------------------------------- guards: an agent can never change these tables

-- Tables only a human may change: grants, budgets, admin users.
create function private.require_human_actor() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if private.current_actor_type() <> 'user' then
    raise exception 'only a human-authenticated request may change %', tg_table_name using errcode = 'CD020';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end
$$;

-- A grant must carry the scope and shop of its agent (no forged agent id, no cross-shop grant).
create function private.ai_tool_grants_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_scope text;
  v_shop uuid;
begin
  if private.current_actor_type() <> 'user' then
    raise exception 'only a human-authenticated request may change %', tg_table_name using errcode = 'CD020';
  end if;
  select a.scope_type, a.shop_id into v_scope, v_shop from public.ai_agents a where a.id = new.agent_id;
  if not found or v_scope is distinct from new.scope_type or v_shop is distinct from new.shop_id then
    raise exception 'grant does not match its agent' using errcode = 'CD022';
  end if;
  return new;
end
$$;

-- Agents: a human may change anything except what the agent IS (scope, shop, kind). A background job may only switch
-- an agent OFF (paused or disabled) and may not touch its autonomy level: the automatic pause of docs/05 section 13 item 6.
create function private.ai_agents_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_actor text := private.current_actor_type();
begin
  if tg_op = 'UPDATE' and (new.scope_type <> old.scope_type or new.shop_id is distinct from old.shop_id or new.kind <> old.kind) then
    raise exception 'the identity of an agent cannot change' using errcode = 'CD021';
  end if;
  if v_actor = 'user' then
    return new;
  end if;
  if v_actor = 'system' and tg_op = 'UPDATE' and new.status in ('paused', 'disabled') and new.autonomy_level = old.autonomy_level then
    return new;
  end if;
  raise exception 'only a human-authenticated request may change %', tg_table_name using errcode = 'CD020';
end
$$;

-- Kill switches: a human may do anything. A background job (automatic pause) may only turn a switch ON.
create function private.ai_kill_switches_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_actor text := private.current_actor_type();
begin
  if v_actor = 'user' then
    return new;
  end if;
  if v_actor = 'system' and new.state = 'blocked' then
    if tg_op = 'INSERT' then return new; end if;
    if new.scope_type = old.scope_type and new.shop_id is not distinct from old.shop_id and new.target is not distinct from old.target
       and new.agent_kind is not distinct from old.agent_kind and new.tool_key is not distinct from old.tool_key then
      return new;
    end if;
  end if;
  raise exception 'only a human-authenticated request may release or change kill switches' using errcode = 'CD020';
end
$$;

-- INSERT and UPDATE only: no backend role has DELETE on these tables, so a delete can only come from the owner role.
create trigger ai_agents_guard before insert or update on public.ai_agents
  for each row execute function private.ai_agents_guard();
create trigger ai_tool_grants_guard before insert or update on public.ai_tool_grants
  for each row execute function private.ai_tool_grants_guard();
create trigger ai_budgets_human_only before insert or update on public.ai_budgets
  for each row execute function private.require_human_actor();
create trigger ai_kill_switches_guard before insert or update on public.ai_kill_switches
  for each row execute function private.ai_kill_switches_guard();
create trigger admin_users_human_only before insert or update on private.admin_users
  for each row execute function private.require_human_actor();

create trigger ai_agents_updated_at before update on public.ai_agents for each row execute function private.set_updated_at();
create trigger ai_tool_grants_updated_at before update on public.ai_tool_grants for each row execute function private.set_updated_at();
create trigger ai_budgets_updated_at before update on public.ai_budgets for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------- RLS and grants

alter table public.ai_agents enable row level security;
alter table public.ai_tool_grants enable row level security;
alter table public.ai_budgets enable row level security;
alter table public.ai_kill_switches enable row level security;

revoke all on public.ai_agents, public.ai_tool_grants, public.ai_budgets, public.ai_kill_switches
  from public, anon, authenticated, app_api, app_worker, app_platform_ai;

-- No client (Supabase role) access: the API reads them for members who hold ai.manage. Client reads come with the
-- screens of the later AI phases. No DELETE for anyone: an agent is switched off, a grant is disabled, a switch is released.
grant select, insert on public.ai_agents to app_api;
grant update (status, autonomy_level, config_version) on public.ai_agents to app_api;
grant select on public.ai_agents to app_worker;
grant update (status, config_version) on public.ai_agents to app_worker;

grant select, insert on public.ai_tool_grants to app_api;
grant update (enabled, limits, granted_by) on public.ai_tool_grants to app_api;
grant select on public.ai_tool_grants to app_worker;

grant select, insert on public.ai_budgets to app_api;
grant update (limit_micros, max_run_micros, max_steps) on public.ai_budgets to app_api;
grant select on public.ai_budgets to app_worker;

grant select, insert on public.ai_kill_switches to app_api, app_worker;
grant update (state, reason, set_by, set_at) on public.ai_kill_switches to app_api, app_worker;

-- One policy shape for all four: only shop-scope rows of the shop in the transaction. Platform rows (shop_id null)
-- are invisible to both backend roles; the platform runtime gets its own policy in the phase that needs it.
create policy ai_agents_backend_all on public.ai_agents for all to app_api, app_worker
  using (scope_type = 'shop' and shop_id = private.current_shop_id())
  with check (scope_type = 'shop' and shop_id = private.current_shop_id());
create policy ai_tool_grants_backend_all on public.ai_tool_grants for all to app_api, app_worker
  using (scope_type = 'shop' and shop_id = private.current_shop_id())
  with check (scope_type = 'shop' and shop_id = private.current_shop_id());
create policy ai_budgets_backend_all on public.ai_budgets for all to app_api, app_worker
  using (scope_type = 'shop' and shop_id = private.current_shop_id())
  with check (scope_type = 'shop' and shop_id = private.current_shop_id());
create policy ai_kill_switches_backend_all on public.ai_kill_switches for all to app_api, app_worker
  using (scope_type = 'shop' and shop_id = private.current_shop_id())
  with check (scope_type = 'shop' and shop_id = private.current_shop_id());

-- ---------------------------------------------------------------- the gateway question: is this blocked?

-- "Any matching switch blocks" (docs/05 section 13 item 4), including the platform-level switches that shop rows
-- cannot see. Security definer so it can read them, but it answers one yes or no and nothing else. Fail closed:
-- an unknown agent kind, or a shop id that is not the transaction's own shop, answers true. The backend wrapper also
-- treats any error as blocked (backend/src/modules/ai/kill-switch.ts).
create function private.ai_is_blocked(p_shop uuid, p_agent_kind text, p_tool_key text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select case
    when p_agent_kind is null or p_agent_kind not in ('customer_chat', 'merchant_assistant', 'company_assistant') then true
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

revoke all on function private.ai_is_blocked(uuid, text, text) from public;
grant execute on function private.ai_is_blocked(uuid, text, text) to app_api, app_worker;
