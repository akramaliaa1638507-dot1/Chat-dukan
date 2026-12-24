-- Phase 25A: prompt versions and their evaluation runs (migration 27). docs/05 sections 15 and 3.1 item 4, docs/01 section 17.2 item 1.
-- Forward-only. Written without a database: NOT run against a real database yet.
--
-- What this adds: the table of prompt versions, the table of evaluation runs, the state machine
--   draft -> evaluating -> approved -> active -> retired (and retired -> active for a rollback),
-- the rule that a version cannot be approved without a PASSED evaluation run of exactly its own text,
-- and one definer reader the gateway will use in phase 25B to find the active prompt.
-- What this does NOT add: routes, screens, the evaluation runner, structured output schemas (all 25B), self-improvement (53D).
--
-- Two kinds of rows, one table:
--   scope_type 'platform': the SHARED prompt of a task and agent kind (written by us, approved by a platform admin).
--                          No backend role can see these rows. The gateway reads them only through private.ai_get_active_prompts.
--   scope_type 'shop':     a prompt that belongs to one shop (for example the merchant's instruction box). Visible to the shop's own transaction only.

-- ---------------------------------------------------------------- who is acting, for this table family

-- 'user' and 'system' come from app.actor_type (set by the backend). A connection that is NOT one of the application roles
-- (the migration owner, the SQL editor) is 'owner'. Anything else is 'denied'. Honest limit: the database cannot prove the
-- backend told the truth about app.actor_type; the grants and the code paths are the real protection.
create function private.prompt_actor() returns text
language sql stable
set search_path = ''
as $$
  select case
    when private.current_actor_type() in ('user', 'system') then private.current_actor_type()
    when current_user in ('app_api', 'app_worker', 'app_platform_ai', 'authenticated', 'anon', 'authenticator', 'service_role') then 'denied'
    else 'owner'
  end
$$;
revoke all on function private.prompt_actor() from public;
grant execute on function private.prompt_actor() to app_api, app_worker;

-- ---------------------------------------------------------------- prompt_versions

create table public.prompt_versions (
  id uuid primary key default gen_random_uuid(),
  scope_type text not null check (scope_type in ('shop', 'platform')),
  shop_id uuid references public.shops (id) on delete cascade,
  task text not null check (task ~ '^[a-z0-9_]{1,64}$'),
  agent_kind text not null check (agent_kind in ('customer_chat', 'merchant_assistant', 'company_assistant')),
  -- Assigned by a trigger: 1, 2, 3 ... per (scope, shop, task, agent kind).
  version integer not null default 0 check (version >= 0),
  content text not null check (char_length(content) between 1 and 20000),
  -- sha256 of the UTF-8 content, set by a trigger (nobody writes it). An evaluation run is bound to this hash.
  content_hash text not null default '' check (content_hash = '' or content_hash ~ '^[0-9a-f]{64}$'),
  -- Name of the answer schema registered in code (phase 25B). The database only checks its shape.
  output_schema_key text not null check (output_schema_key ~ '^[a-z][a-z0-9_]{0,63}$'),
  status text not null default 'draft' check (status in ('draft', 'evaluating', 'approved', 'active', 'retired')),
  eval_run_id uuid,
  approved_by uuid,
  approved_at timestamptz,
  activated_at timestamptz,
  retired_at timestamptz,
  retired_reason text check (retired_reason is null or char_length(retired_reason) between 1 and 300),
  -- The version that was active when this one was activated (the rollback target to look at first). Set by the trigger.
  previous_version_id uuid references public.prompt_versions (id),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint prompt_versions_scope_has_shop check ((scope_type = 'shop') = (shop_id is not null)),
  constraint prompt_versions_kind_matches_scope check ((agent_kind = 'company_assistant') <= (scope_type = 'platform')),
  constraint prompt_versions_approval_fields check (
    (status in ('draft', 'evaluating') and approved_at is null and approved_by is null)
    or (status in ('approved', 'active', 'retired') and (approved_at is null) = (approved_by is null))
  )
);
-- Note on the kind check: the company assistant lives only in platform scope; the shared prompts of the two shop agent kinds are
-- also platform scope (written by us for all shops), so platform scope may hold any kind and shop scope may not hold the company kind.

create unique index prompt_versions_slot_version on public.prompt_versions (
  scope_type, coalesce(shop_id, '00000000-0000-0000-0000-000000000000'::uuid), task, agent_kind, version
);
-- At most one ACTIVE version per slot (docs/01 section 17.2 item 1).
create unique index prompt_versions_one_active on public.prompt_versions (
  scope_type, coalesce(shop_id, '00000000-0000-0000-0000-000000000000'::uuid), task, agent_kind
) where status = 'active';
create index prompt_versions_shop_idx on public.prompt_versions (shop_id, task, agent_kind, version desc);

-- ---------------------------------------------------------------- prompt_eval_runs

-- One row per evaluation of one prompt version against a FIXED evaluation set that lives in code (docs/05 section 15 item 3:
-- the sets and thresholds are edited only by humans in code review, never by an agent or a request). The worker creates the row
-- and later writes the result. No human request can write a result, so nobody can mark a run as passed by hand through the API.
create table public.prompt_eval_runs (
  id uuid primary key default gen_random_uuid(),
  prompt_version_id uuid not null references public.prompt_versions (id),
  scope_type text not null check (scope_type in ('shop', 'platform')),
  shop_id uuid references public.shops (id) on delete cascade,
  -- Copy of the version's hash at the start: a run only counts for exactly this text.
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  eval_set_key text not null check (eval_set_key ~ '^[a-z][a-z0-9_]{0,63}$'),
  eval_set_hash text not null check (eval_set_hash ~ '^[0-9a-f]{64}$'),
  -- Thousandths, integers (no float): 950 means 0.950. The threshold comes from code at the start of the run.
  threshold_milli integer not null check (threshold_milli between 0 and 1000),
  outcome text not null default 'pending' check (outcome in ('pending', 'passed', 'failed', 'error')),
  cases_total integer not null default 0 check (cases_total >= 0),
  cases_passed integer not null default 0 check (cases_passed >= 0),
  score_milli integer not null default 0 check (score_milli between 0 and 1000),
  error_reason text check (error_reason is null or char_length(error_reason) <= 64),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint prompt_eval_runs_scope_has_shop check ((scope_type = 'shop') = (shop_id is not null)),
  constraint prompt_eval_runs_counts check (cases_passed <= cases_total),
  -- A pass needs real cases, a score at or over the threshold, and a finish time.
  constraint prompt_eval_runs_pass_is_real check (
    outcome <> 'passed' or (cases_total > 0 and score_milli >= threshold_milli and finished_at is not null)
  ),
  constraint prompt_eval_runs_finished check ((outcome = 'pending') = (finished_at is null))
);
create index prompt_eval_runs_version_idx on public.prompt_eval_runs (prompt_version_id, created_at desc);
create index prompt_eval_runs_shop_idx on public.prompt_eval_runs (shop_id);

alter table public.prompt_versions
  add constraint prompt_versions_eval_run_fk foreign key (eval_run_id) references public.prompt_eval_runs (id);

-- ---------------------------------------------------------------- guard: prompt_eval_runs

create function private.prompt_eval_runs_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_actor text := private.prompt_actor();
  v public.prompt_versions%rowtype;
begin
  if tg_op = 'INSERT' then
    -- Only a background job (or the owner) starts a run: a human request cannot create or finish one.
    if v_actor not in ('system', 'owner') then
      raise exception 'only the evaluation runner may write evaluation runs' using errcode = 'CD030';
    end if;
    select * into v from public.prompt_versions where id = new.prompt_version_id;
    if not found then
      raise exception 'unknown prompt version' using errcode = 'CD031';
    end if;
    if v.status <> 'evaluating' then
      raise exception 'a version is evaluated only while it is in state evaluating' using errcode = 'CD031';
    end if;
    if v.scope_type is distinct from new.scope_type or v.shop_id is distinct from new.shop_id then
      raise exception 'the run does not match the scope of its version' using errcode = 'CD031';
    end if;
    -- The run starts pending, whatever the caller sent.
    if new.outcome <> 'pending' or new.cases_total <> 0 or new.cases_passed <> 0 or new.score_milli <> 0 then
      raise exception 'a run starts pending with no result' using errcode = 'CD032';
    end if;
    new.content_hash := v.content_hash;
    return new;
  end if;

  -- UPDATE: one change only, pending to a result, by the runner. Everything else is frozen.
  if v_actor not in ('system', 'owner') then
    raise exception 'only the evaluation runner may write evaluation runs' using errcode = 'CD030';
  end if;
  if old.outcome <> 'pending' then
    raise exception 'a finished evaluation run cannot change' using errcode = 'CD032';
  end if;
  if new.outcome = 'pending' then
    raise exception 'a pending run can only move to passed, failed or error' using errcode = 'CD032';
  end if;
  if new.id <> old.id or new.prompt_version_id <> old.prompt_version_id or new.scope_type <> old.scope_type
     or new.shop_id is distinct from old.shop_id or new.content_hash <> old.content_hash
     or new.eval_set_key <> old.eval_set_key or new.eval_set_hash <> old.eval_set_hash
     or new.threshold_milli <> old.threshold_milli or new.created_at <> old.created_at then
    raise exception 'only the result of an evaluation run may be written' using errcode = 'CD032';
  end if;
  return new;
end
$$;

create trigger prompt_eval_runs_guard before insert or update on public.prompt_eval_runs
  for each row execute function private.prompt_eval_runs_guard();

-- ---------------------------------------------------------------- approver check (definer: it reads memberships)

-- True when the user is an active member of the shop whose role holds ai.approve. For platform rows the approver must be an
-- active admin in private.admin_users. A definer function because the application roles cannot read those tables.
create function private.prompt_approver_ok(p_scope text, p_shop uuid, p_user uuid) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select case
    when p_user is null then false
    when p_scope = 'platform' then exists (select 1 from private.admin_users a where a.user_id = p_user and a.status = 'active')
    else exists (
      select 1
      from public.memberships m
      join public.role_permissions rp on rp.role_id = m.role_id
      where m.shop_id = p_shop and m.user_id = p_user and m.status = 'active' and rp.permission_key = 'ai.approve'
    )
  end
$$;
revoke all on function private.prompt_approver_ok(text, uuid, uuid) from public;
grant execute on function private.prompt_approver_ok(text, uuid, uuid) to app_api, app_worker;

-- ---------------------------------------------------------------- guard: prompt_versions

create function private.prompt_versions_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_actor text := private.prompt_actor();
  v_run public.prompt_eval_runs%rowtype;
  v_other uuid;
begin
  if v_actor not in ('user', 'owner') then
    raise exception 'only a human-authenticated request may change prompt versions' using errcode = 'CD020';
  end if;

  if tg_op = 'INSERT' then
    -- A new version always starts as a draft, with no approval, no evaluation and no history. The version number and
    -- the hash are ours, not the caller's. Shop rows need a shop member acting in that shop.
    if new.status <> 'draft' or new.eval_run_id is not null or new.approved_by is not null or new.approved_at is not null
       or new.activated_at is not null or new.retired_at is not null or new.retired_reason is not null or new.previous_version_id is not null then
      raise exception 'a new prompt version must be a plain draft' using errcode = 'CD033';
    end if;
    if v_actor = 'user' and (new.scope_type <> 'shop' or new.shop_id is distinct from private.current_shop_id()) then
      raise exception 'a request may only create prompt versions of its own shop' using errcode = 'CD033';
    end if;
    select coalesce(max(p.version), 0) + 1 into new.version
    from public.prompt_versions p
    where p.scope_type = new.scope_type and p.shop_id is not distinct from new.shop_id
      and p.task = new.task and p.agent_kind = new.agent_kind;
    new.content_hash := encode(sha256(convert_to(new.content, 'UTF8')), 'hex');
    new.created_by := coalesce(private.current_user_id(), new.created_by);
    return new;
  end if;

  -- ------------------------------------------------ UPDATE
  -- Identity never changes.
  if new.id <> old.id or new.scope_type <> old.scope_type or new.shop_id is distinct from old.shop_id or new.task <> old.task
     or new.agent_kind <> old.agent_kind or new.version <> old.version or new.created_at <> old.created_at
     or new.created_by is distinct from old.created_by then
    raise exception 'the identity of a prompt version cannot change' using errcode = 'CD034';
  end if;

  -- Text and schema key change only inside a draft; the hash follows the text.
  if old.status = 'draft' and new.status = 'draft' then
    if new.content is distinct from old.content then
      new.content_hash := encode(sha256(convert_to(new.content, 'UTF8')), 'hex');
    end if;
    if new.eval_run_id is not null or new.approved_by is not null or new.approved_at is not null or new.activated_at is not null
       or new.retired_at is not null or new.previous_version_id is not null or new.retired_reason is not null then
      raise exception 'a draft carries no approval or history' using errcode = 'CD033';
    end if;
    return new;
  end if;
  if new.content is distinct from old.content or new.content_hash <> old.content_hash or new.output_schema_key <> old.output_schema_key then
    raise exception 'the text of a prompt version cannot change after the draft state' using errcode = 'CD034';
  end if;

  if new.status = old.status then
    -- No other change is allowed without a state change.
    if new.eval_run_id is distinct from old.eval_run_id or new.approved_by is distinct from old.approved_by
       or new.approved_at is distinct from old.approved_at or new.activated_at is distinct from old.activated_at
       or new.retired_at is distinct from old.retired_at or new.retired_reason is distinct from old.retired_reason
       or new.previous_version_id is distinct from old.previous_version_id then
      raise exception 'approval and history fields change only with a state change' using errcode = 'CD034';
    end if;
    return new;
  end if;

  -- ------------------------------------------------ the allowed moves (mirrored in shared/src/prompts.ts, tested)
  if old.status = 'draft' and new.status = 'evaluating' then
    if new.eval_run_id is not null or new.approved_by is not null or new.approved_at is not null then
      raise exception 'submitting for evaluation carries no approval' using errcode = 'CD033';
    end if;
    return new;

  elsif old.status = 'evaluating' and new.status = 'draft' then
    -- Back to editing (for example after a failed run). New text means a new hash and a new run.
    if new.eval_run_id is not null or new.approved_by is not null or new.approved_at is not null then
      raise exception 'back to draft clears everything' using errcode = 'CD033';
    end if;
    return new;

  elsif old.status = 'evaluating' and new.status = 'approved' then
    -- THE GATE: a passed run of exactly this text, and an approving human who is allowed to approve.
    if new.eval_run_id is null then
      raise exception 'approval needs an evaluation run' using errcode = 'CD035';
    end if;
    select * into v_run from public.prompt_eval_runs r where r.id = new.eval_run_id;
    if not found or v_run.prompt_version_id <> old.id or v_run.outcome <> 'passed' or v_run.content_hash <> old.content_hash
       or v_run.scope_type <> old.scope_type or v_run.shop_id is distinct from old.shop_id then
      raise exception 'approval needs a passed evaluation run of exactly this version' using errcode = 'CD035';
    end if;
    if new.approved_by is null or new.approved_at is null then
      raise exception 'approval needs an approver' using errcode = 'CD035';
    end if;
    if v_actor = 'user' and new.approved_by is distinct from private.current_user_id() then
      raise exception 'the approver must be the signed-in person' using errcode = 'CD035';
    end if;
    if not private.prompt_approver_ok(old.scope_type, old.shop_id, new.approved_by) then
      raise exception 'this person may not approve prompts' using errcode = 'CD035';
    end if;
    return new;

  elsif old.status = 'approved' and new.status = 'active' then
    -- Activation: the one active version of the slot is retired first, in the same transaction.
    if new.eval_run_id is distinct from old.eval_run_id or new.approved_by is distinct from old.approved_by or new.approved_at is distinct from old.approved_at then
      raise exception 'activation does not change the approval' using errcode = 'CD034';
    end if;
    select p.id into v_other from public.prompt_versions p
    where p.scope_type = old.scope_type and p.shop_id is not distinct from old.shop_id and p.task = old.task
      and p.agent_kind = old.agent_kind and p.status = 'active' and p.id <> old.id;
    if v_other is not null then
      update public.prompt_versions set status = 'retired', retired_at = now(), retired_reason = 'replaced' where id = v_other;
    end if;
    new.previous_version_id := v_other;
    new.activated_at := now();
    new.retired_at := null;
    new.retired_reason := null;
    return new;

  elsif old.status = 'retired' and new.status = 'active' then
    -- ROLLBACK: only a version that was approved once may come back. One action, and the bad version is retired.
    if old.approved_at is null then
      raise exception 'only a version that was approved may be re-activated' using errcode = 'CD036';
    end if;
    if new.eval_run_id is distinct from old.eval_run_id or new.approved_by is distinct from old.approved_by or new.approved_at is distinct from old.approved_at then
      raise exception 'activation does not change the approval' using errcode = 'CD034';
    end if;
    select p.id into v_other from public.prompt_versions p
    where p.scope_type = old.scope_type and p.shop_id is not distinct from old.shop_id and p.task = old.task
      and p.agent_kind = old.agent_kind and p.status = 'active' and p.id <> old.id;
    if v_other is not null then
      update public.prompt_versions set status = 'retired', retired_at = now(), retired_reason = 'rolled_back' where id = v_other;
    end if;
    new.previous_version_id := v_other;
    new.activated_at := now();
    new.retired_at := null;
    new.retired_reason := null;
    return new;

  elsif old.status in ('approved', 'active') and new.status = 'retired' then
    if new.retired_reason is null then
      raise exception 'retiring needs a reason' using errcode = 'CD033';
    end if;
    new.retired_at := now();
    return new;
  end if;

  raise exception 'a prompt version cannot move from % to %', old.status, new.status using errcode = 'CD036';
end
$$;

-- INSERT and UPDATE only: no backend role has DELETE, so a delete can only come from the owner or from a shop cascade.
create trigger prompt_versions_guard before insert or update on public.prompt_versions
  for each row execute function private.prompt_versions_guard();
create trigger prompt_versions_updated_at before update on public.prompt_versions
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------- RLS and grants

alter table public.prompt_versions enable row level security;
alter table public.prompt_eval_runs enable row level security;

revoke all on public.prompt_versions, public.prompt_eval_runs from public, anon, authenticated, app_api, app_worker, app_platform_ai;

-- The API (a human, a member with ai.approve or ai.manage, checked in code) creates and moves versions of ITS shop. The columns
-- it may update are the draft text, the key, the status and the approval and history fields; the trigger decides what is legal.
grant select, insert on public.prompt_versions to app_api;
grant update (content, output_schema_key, status, eval_run_id, approved_by, approved_at, activated_at, retired_at, retired_reason, previous_version_id)
  on public.prompt_versions to app_api;
grant select on public.prompt_versions to app_worker;

-- Evaluation runs: the worker writes them (system), the API only reads them.
grant select, insert on public.prompt_eval_runs to app_worker;
grant update (outcome, cases_total, cases_passed, score_milli, error_reason, finished_at) on public.prompt_eval_runs to app_worker;
grant select on public.prompt_eval_runs to app_api;

-- Shop rows of the transaction's own shop only. Platform rows (shop_id null) are invisible to both backend roles.
create policy prompt_versions_backend_all on public.prompt_versions for all to app_api, app_worker
  using (scope_type = 'shop' and shop_id = private.current_shop_id())
  with check (scope_type = 'shop' and shop_id = private.current_shop_id());
create policy prompt_eval_runs_backend_all on public.prompt_eval_runs for all to app_api, app_worker
  using (scope_type = 'shop' and shop_id = private.current_shop_id())
  with check (scope_type = 'shop' and shop_id = private.current_shop_id());

-- ---------------------------------------------------------------- the gateway's reader (phase 25B uses it)

-- The ACTIVE prompts for one task and agent kind: the shared one (platform) and the shop's own (if any). Fail closed: a shop id that
-- is not the transaction's own shop, an unknown kind, or a platform kind asked for with a shop all answer null. The company
-- assistant has no shop: ask with p_shop null. The caller decides what a missing shared prompt means (the gateway refuses the call).
create function private.ai_get_active_prompts(p_shop uuid, p_task text, p_kind text) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select case
    when p_kind is null or p_kind not in ('customer_chat', 'merchant_assistant', 'company_assistant') then null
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
revoke all on function private.ai_get_active_prompts(uuid, text, text) from public;
grant execute on function private.ai_get_active_prompts(uuid, text, text) to app_worker;
