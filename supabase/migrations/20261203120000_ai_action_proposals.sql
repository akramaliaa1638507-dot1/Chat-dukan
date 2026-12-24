-- Phase 33C-1: ACTION PROPOSALS, the database part (migration 36). Forward-only. Written without a database: NOT run yet.
-- Only the table, its state machine, its rights and the link from a tool call. The service, the API, the executor change, the expiry job and the
-- screens are later steps (33C-2 to 33C-5). Nothing creates a proposal yet: the executor still refuses a sensitive tool as `proposals_not_available`.
--
-- ai_action_proposals (docs/05 section 7.2): a `sensitive` tool call becomes ONE row here instead of an effect, and waits for a human.
--   * SHOP scope only (platform proposals come with 53C). Created by the backend worker (actor `ai` or `system`) in the transaction of the run.
--   * Stores the tool key, the VALIDATED input (it may name a customer or an order: erased with them by a handler, data map), a summary written by
--     the BACKEND from that input (never free model text), the ids of the evidence the run relied on, the run, and an expiry (default 24 hours).
--   * States: proposed, approved, rejected, expired, executing, executed, failed, cancelled. A trigger holds the transition table:
--       proposed  -> approved | rejected | cancelled   (by a PERSON: an active member with `ai.approve`, before the expiry)
--       proposed  -> expired                           (by the backend, after the expiry)
--       approved  -> executing | failed | expired      (by the backend; executing only once)
--       executing -> executed | failed                 (by the backend)
--     Every other state is final. The agent can never approve (a decision is written by actor `user` only); the proposer (an agent) and the
--     approver (a person) differ by construction. The tool's own `required_permission` is checked by the service (33C-2), not here.
--   * Only the state, its reason code, the decision and the execution time ever change; everything else is fixed at creation.
-- ai_tool_calls.proposal_id (already there, plain) now points here. Deferred, so the call and the proposal are written in one transaction in either order.

create table public.ai_action_proposals (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  scope_type text not null default 'shop' check (scope_type = 'shop'),
  agent_id uuid not null references public.ai_agents (id) on delete cascade,
  run_id uuid not null references public.ai_agent_runs (id) on delete cascade,
  tool_key text not null check (char_length(tool_key) <= 80 and tool_key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  input jsonb not null check (jsonb_typeof(input) = 'object' and pg_column_size(input) <= 4096),
  summary text not null check (char_length(summary) between 1 and 500),
  evidence jsonb not null default '[]'::jsonb check (jsonb_typeof(evidence) = 'array' and jsonb_array_length(evidence) <= 20 and pg_column_size(evidence) <= 2048),
  status text not null default 'proposed' check (status in ('proposed', 'approved', 'rejected', 'expired', 'executing', 'executed', 'failed', 'cancelled')),
  status_reason text check (status_reason is null or (char_length(status_reason) <= 64 and status_reason ~ '^[a-z][a-z0-9_]*$')),
  decided_by uuid references public.profiles (user_id) on delete set null,
  decided_at timestamptz,
  executed_at timestamptz,
  expires_at timestamptz not null default (now() + interval '24 hours'),
  created_at timestamptz not null default now(),
  constraint ai_action_proposals_expiry_after_creation check (expires_at > created_at),
  -- A failure or a refusal to run says why, with a code; no other state has a reason.
  constraint ai_action_proposals_reason_matches_status check ((status = 'failed') = (status_reason is not null)),
  -- A decision by a person has the time; a proposal nobody decided has none. (The person may be gone later: `decided_by` can become null.)
  constraint ai_action_proposals_decision_matches_status check (
    (status in ('approved', 'rejected', 'cancelled')) = (decided_at is not null)
    or status in ('executing', 'executed', 'failed', 'expired')
  ),
  constraint ai_action_proposals_executed_has_time check ((status = 'executed') = (executed_at is not null))
);
create index ai_action_proposals_shop_status on public.ai_action_proposals (shop_id, status, created_at desc);
create index ai_action_proposals_run on public.ai_action_proposals (run_id);

alter table public.ai_tool_calls
  add constraint ai_tool_calls_proposal_fk foreign key (proposal_id) references public.ai_action_proposals (id) on delete set null deferrable initially deferred;

-- ---------------------------------------------------------------- guards

-- A proposal is created by the backend, in the shop of its agent and run, in the state `proposed`, with nothing decided.
create function private.ai_action_proposals_insert_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if private.current_actor_type() not in ('system', 'ai') then
    raise exception 'a proposal is created by the backend' using errcode = 'CD050';
  end if;
  if new.status <> 'proposed' or new.status_reason is not null or new.decided_by is not null or new.decided_at is not null or new.executed_at is not null then
    raise exception 'a proposal starts as proposed and undecided' using errcode = 'CD050';
  end if;
  if not exists (select 1 from public.ai_agents a where a.id = new.agent_id and a.shop_id = new.shop_id and a.scope_type = 'shop')
     or not exists (select 1 from public.ai_agent_runs r where r.id = new.run_id and r.agent_id = new.agent_id and r.shop_id = new.shop_id) then
    raise exception 'the agent and the run must belong to the shop of the proposal' using errcode = 'CD051';
  end if;
  return new;
end
$$;
create trigger ai_action_proposals_insert_guard before insert on public.ai_action_proposals
  for each row execute function private.ai_action_proposals_insert_guard();

-- The state machine and who may move it. Only the state, its reason, the decision and the execution time change.
create function private.ai_action_proposals_update_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_actor text := private.current_actor_type();
  v_perms text[];
begin
  if new.id <> old.id or new.shop_id <> old.shop_id or new.scope_type <> old.scope_type or new.agent_id <> old.agent_id or new.run_id <> old.run_id
     or new.tool_key <> old.tool_key or new.input <> old.input or new.summary <> old.summary or new.evidence <> old.evidence
     or new.expires_at <> old.expires_at or new.created_at <> old.created_at then
    raise exception 'only the state of a proposal changes' using errcode = 'CD052';
  end if;
  if not (
       (old.status = 'proposed'  and new.status in ('approved', 'rejected', 'cancelled', 'expired'))
    or (old.status = 'approved'  and new.status in ('executing', 'failed', 'expired'))
    or (old.status = 'executing' and new.status in ('executed', 'failed'))
  ) then
    raise exception 'proposal state % to % is not allowed', old.status, new.status using errcode = 'CD053';
  end if;
  if new.status in ('approved', 'rejected', 'cancelled') then
    -- A decision is a PERSON, as themselves, an active member with ai.approve, and only before the expiry. The agent never decides.
    if v_actor <> 'user' or private.current_user_id() is distinct from new.decided_by then
      raise exception 'a proposal is decided by a person, as themselves' using errcode = 'CD054';
    end if;
    v_perms := private.member_permissions(old.shop_id, new.decided_by);
    if v_perms is null or not ('ai.approve' = any (v_perms)) then
      raise exception 'only an active member with ai.approve may decide a proposal' using errcode = 'CD054';
    end if;
    if old.expires_at <= now() then
      raise exception 'the proposal has expired' using errcode = 'CD055';
    end if;
  else
    -- Expiry, execution and failure belong to the backend. A decision already taken is never changed.
    if v_actor not in ('system', 'ai') then
      raise exception 'only the backend moves a proposal after the decision' using errcode = 'CD054';
    end if;
    if new.status = 'expired' and old.expires_at > now() then
      raise exception 'the proposal has not expired yet' using errcode = 'CD055';
    end if;
    if new.decided_by is distinct from old.decided_by or new.decided_at is distinct from old.decided_at then
      raise exception 'the decision of a proposal never changes' using errcode = 'CD052';
    end if;
    if new.status = 'executed' then new.executed_at := coalesce(new.executed_at, now()); end if;
  end if;
  return new;
end
$$;
create trigger ai_action_proposals_update_guard before update on public.ai_action_proposals
  for each row execute function private.ai_action_proposals_update_guard();

-- ---------------------------------------------------------------- rights and row security

alter table public.ai_action_proposals enable row level security;

revoke all on public.ai_action_proposals from public, anon, authenticated, app_api, app_worker, app_platform_ai;

-- The API: read, and decide (state, decision). The worker: read, create, and move the state after the decision. Nobody deletes: a proposal goes with
-- its shop or its run, or by the retention rule of the data map.
grant select on public.ai_action_proposals to app_api;
grant update (status, status_reason, decided_by, decided_at) on public.ai_action_proposals to app_api;
grant select, insert on public.ai_action_proposals to app_worker;
grant update (status, status_reason, executed_at) on public.ai_action_proposals to app_worker;

create policy ai_action_proposals_api_read on public.ai_action_proposals for select to app_api
  using (shop_id = private.current_shop_id());
create policy ai_action_proposals_api_decide on public.ai_action_proposals for update to app_api
  using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());
create policy ai_action_proposals_worker_all on public.ai_action_proposals for all to app_worker
  using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());
