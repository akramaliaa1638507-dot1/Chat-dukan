-- Phase 33A-1 (guards widened in 33A-2 from `system` to `system` or `ai`, because a tool call runs in the agent transaction; still never `user`): the run and tool call records of the agent runtime (migration 32). Forward-only. Written without a database: NOT run yet.
-- Only the TABLES and their rules. The loop, the tool executor and the `agent.run` job come in 33A-2 and 33A-3; nothing writes here yet.
-- Codes, numbers and ids only: no prompt text and no answer text (docs/01 section 12). `ai_tool_calls.input_redacted` holds a REDACTED copy of the
-- tool input made by code (never raw customer text); the real input is not stored, only its hash.
--
-- ai_agent_runs: one row per run of an agent (a turn of the customer chat agent, a turn of an assistant thread, a scheduled job).
--   * Only the worker (actor `system`) starts and updates runs. A run starts `running` with zero counters and ends once: `succeeded`, `stopped`
--     (a bound was hit or a switch stopped it, `end_reason` says which) or `failed`. A finished run never changes again.
--   * `unique (agent_id, trigger_type, trigger_ref)`: the same trigger (a message id, an event id) can start only one run, so a repeated job resumes or
--     is refused, it does not run twice.
--   * `unique (agent_id, thread_key) where running`: one running run per conversation or thread at a time (docs/05 section 7.1 item 1).
--   * A run cannot start another run: there is no parent column and the insert guard only accepts a run for an active agent.
--   * Observability (33A-3b-1): `attempts` and `last_attempt_at` count how often the job tried the run (a resume after a crash is another attempt),
--     `correlation_id` links the run to the message or event that caused it; duration is `ended_at - started_at`, failure category is `end_reason`,
--     budget use is `cost_micros`, retry history is `attempts`.
-- ai_tool_calls: one row per tool call of a run, written in the same transaction as the effect (33A-2). Append only: no update, no delete.
--   * `unique (run_id, seq)` and a trigger that only accepts the next number: calls are numbered 1, 2, 3 without gaps.
--   * `unique (agent_id, idempotency_key)`: a repeated call (after a crash) is found by its key and is not run or recorded twice.
-- Scope, shop and agent are COPIED from the agent (same pattern as ai_tool_grants) and checked by triggers, so row policies need no join.
-- No foreign key from `proposal_id` (the proposal table comes in 33C). Rows go with the shop (cascade).

create table public.ai_agent_runs (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.ai_agents (id) on delete cascade,
  scope_type text not null check (scope_type in ('shop', 'platform')),
  shop_id uuid references public.shops (id) on delete cascade,
  agent_kind text not null check (agent_kind in ('customer_chat', 'merchant_assistant', 'company_assistant')),
  trigger_type text not null check (trigger_type in ('customer_message', 'merchant_message', 'schedule', 'event', 'manual')),
  trigger_ref text check (trigger_ref is null or char_length(trigger_ref) between 1 and 100),
  thread_key text check (thread_key is null or char_length(thread_key) between 1 and 100),
  principal_user_id uuid,
  status text not null default 'running' check (status in ('running', 'succeeded', 'stopped', 'failed')),
  end_reason text check (end_reason is null or (char_length(end_reason) <= 64 and end_reason ~ '^[a-z][a-z0-9_]*$')),
  steps int not null default 0 check (steps between 0 and 100),
  tool_calls int not null default 0 check (tool_calls between 0 and 100),
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  cost_micros bigint not null default 0 check (cost_micros >= 0),
  attempts int not null default 0 check (attempts between 0 and 50),
  last_attempt_at timestamptz,
  correlation_id text check (correlation_id is null or char_length(correlation_id) between 1 and 100),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  constraint ai_agent_runs_scope_has_shop check ((scope_type = 'shop') = (shop_id is not null)),
  constraint ai_agent_runs_ended_matches_status check ((status = 'running') = (ended_at is null)),
  constraint ai_agent_runs_end_reason_when_ended check (status = 'running' or end_reason is not null)
);
create unique index ai_agent_runs_trigger_key on public.ai_agent_runs (agent_id, trigger_type, trigger_ref) where trigger_ref is not null;
create unique index ai_agent_runs_one_running_per_thread on public.ai_agent_runs (agent_id, thread_key) where status = 'running' and thread_key is not null;
create index ai_agent_runs_shop_started on public.ai_agent_runs (shop_id, started_at desc);

create table public.ai_tool_calls (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.ai_agent_runs (id) on delete cascade,
  seq int not null check (seq between 1 and 100),
  agent_id uuid not null references public.ai_agents (id) on delete cascade,
  scope_type text not null check (scope_type in ('shop', 'platform')),
  shop_id uuid references public.shops (id) on delete cascade,
  tool_key text not null check (char_length(tool_key) <= 80 and tool_key ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  risk_class text not null check (risk_class in ('read', 'draft', 'bounded_write', 'sensitive')),
  input_hash text not null check (input_hash ~ '^[0-9a-f]{64}$'),
  input_redacted jsonb not null default '{}'::jsonb check (jsonb_typeof(input_redacted) = 'object' and pg_column_size(input_redacted) <= 4096),
  outcome text not null check (outcome in ('executed', 'refused', 'proposed', 'failed')),
  refusal_reason text check (refusal_reason is null or (char_length(refusal_reason) <= 64 and refusal_reason ~ '^[a-z][a-z0-9_]*$')),
  proposal_id uuid,
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 100),
  created_at timestamptz not null default now(),
  constraint ai_tool_calls_scope_has_shop check ((scope_type = 'shop') = (shop_id is not null)),
  -- A refused or failed call says why, with a code; an executed or proposed call has no reason. (The column keeps its name; a failure code such as tool_error also goes here.)
  constraint ai_tool_calls_reason_matches_outcome check ((outcome in ('refused', 'failed')) = (refusal_reason is not null)),
  constraint ai_tool_calls_proposal_only_when_proposed check (proposal_id is null or outcome = 'proposed'),
  constraint ai_tool_calls_run_seq unique (run_id, seq),
  constraint ai_tool_calls_idempotency unique (agent_id, idempotency_key)
);

-- ---------------------------------------------------------------- guards

-- A run starts only from the backend, for an ACTIVE agent, with the scope, shop and kind of that agent, and with nothing counted yet.
create function private.ai_agent_runs_insert_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_scope text;
  v_shop uuid;
  v_kind text;
  v_status text;
begin
  if private.current_actor_type() not in ('system', 'ai') then
    raise exception 'only the backend (a job or an agent run) may start an agent run' using errcode = 'CD020';
  end if;
  select a.scope_type, a.shop_id, a.kind, a.status into v_scope, v_shop, v_kind, v_status from public.ai_agents a where a.id = new.agent_id;
  if not found or v_scope is distinct from new.scope_type or v_shop is distinct from new.shop_id or v_kind is distinct from new.agent_kind then
    raise exception 'the run does not match its agent' using errcode = 'CD022';
  end if;
  if v_status <> 'active' then
    raise exception 'the agent is not active' using errcode = 'CD023';
  end if;
  if new.status <> 'running' or new.ended_at is not null or new.end_reason is not null
     or new.steps <> 0 or new.tool_calls <> 0 or new.input_tokens <> 0 or new.output_tokens <> 0 or new.cost_micros <> 0
     or new.attempts <> 0 or new.last_attempt_at is not null then
    raise exception 'a run starts running with nothing counted' using errcode = 'CD024';
  end if;
  return new;
end
$$;

-- A run changes only while it is running, only from the backend, never loses what it counted, and never changes who or what it is.
create function private.ai_agent_runs_update_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if private.current_actor_type() not in ('system', 'ai') then
    raise exception 'only the backend (a job or an agent run) may change an agent run' using errcode = 'CD020';
  end if;
  if old.status <> 'running' then
    raise exception 'a finished agent run never changes' using errcode = 'CD025';
  end if;
  if new.agent_id <> old.agent_id or new.scope_type <> old.scope_type or new.shop_id is distinct from old.shop_id or new.agent_kind <> old.agent_kind
     or new.trigger_type <> old.trigger_type or new.trigger_ref is distinct from old.trigger_ref or new.thread_key is distinct from old.thread_key
     or new.principal_user_id is distinct from old.principal_user_id or new.correlation_id is distinct from old.correlation_id or new.started_at <> old.started_at then
    raise exception 'the identity of an agent run cannot change' using errcode = 'CD021';
  end if;
  if new.steps < old.steps or new.tool_calls < old.tool_calls or new.input_tokens < old.input_tokens or new.output_tokens < old.output_tokens or new.cost_micros < old.cost_micros or new.attempts < old.attempts then
    raise exception 'the counters of an agent run never go down' using errcode = 'CD026';
  end if;
  return new;
end
$$;

-- A tool call is added by the backend, to a RUNNING run of the same agent and shop, with the next number.
create function private.ai_tool_calls_insert_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_agent uuid;
  v_scope text;
  v_shop uuid;
  v_status text;
  v_last int;
begin
  if private.current_actor_type() not in ('system', 'ai') then
    raise exception 'only the backend (a job or an agent run) may record a tool call' using errcode = 'CD020';
  end if;
  select r.agent_id, r.scope_type, r.shop_id, r.status into v_agent, v_scope, v_shop, v_status from public.ai_agent_runs r where r.id = new.run_id;
  if not found or v_agent <> new.agent_id or v_scope <> new.scope_type or v_shop is distinct from new.shop_id then
    raise exception 'the tool call does not match its run' using errcode = 'CD022';
  end if;
  if v_status <> 'running' then
    raise exception 'a finished agent run takes no more tool calls' using errcode = 'CD025';
  end if;
  select coalesce(max(c.seq), 0) into v_last from public.ai_tool_calls c where c.run_id = new.run_id;
  if new.seq <> v_last + 1 then
    raise exception 'tool calls are numbered one after the other' using errcode = 'CD026';
  end if;
  return new;
end
$$;

create trigger ai_agent_runs_insert_guard before insert on public.ai_agent_runs
  for each row execute function private.ai_agent_runs_insert_guard();
create trigger ai_agent_runs_update_guard before update on public.ai_agent_runs
  for each row execute function private.ai_agent_runs_update_guard();
create trigger ai_tool_calls_insert_guard before insert on public.ai_tool_calls
  for each row execute function private.ai_tool_calls_insert_guard();

-- ---------------------------------------------------------------- rights and row security

alter table public.ai_agent_runs enable row level security;
alter table public.ai_tool_calls enable row level security;

revoke all on public.ai_agent_runs, public.ai_tool_calls from public, anon, authenticated, app_api, app_worker, app_platform_ai;

-- The worker writes. The API may read them later (run history screens, the approval inbox). No DELETE for anyone, no UPDATE on tool calls.
grant select, insert on public.ai_agent_runs to app_worker;
grant update (status, end_reason, steps, tool_calls, input_tokens, output_tokens, cost_micros, attempts, last_attempt_at, ended_at) on public.ai_agent_runs to app_worker;
grant select on public.ai_agent_runs to app_api;
grant select, insert on public.ai_tool_calls to app_worker;
grant select on public.ai_tool_calls to app_api;

-- Shop rows of the shop of the transaction only. Platform rows (shop_id null) are invisible to both backend roles, like the other AI tables.
create policy ai_agent_runs_backend_all on public.ai_agent_runs for all to app_api, app_worker
  using (scope_type = 'shop' and shop_id = private.current_shop_id())
  with check (scope_type = 'shop' and shop_id = private.current_shop_id());
create policy ai_tool_calls_backend_all on public.ai_tool_calls for all to app_api, app_worker
  using (scope_type = 'shop' and shop_id = private.current_shop_id())
  with check (scope_type = 'shop' and shop_id = private.current_shop_id());
