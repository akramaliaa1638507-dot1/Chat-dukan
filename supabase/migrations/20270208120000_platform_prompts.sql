-- Phase 266, migration 107: shared (platform) prompts can be written, evaluated, approved and activated. Forward-only.
-- The rules of migration 27 stay: no approval without a PASSED run of exactly this text, and only the worker writes runs.

-- A platform engineer or super admin (with MFA) may create platform drafts. Everything else in the guard is as in migration 27.
create or replace function private.prompt_versions_guard() returns trigger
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
    if v_actor = 'user' and not (case new.scope_type
         when 'shop' then new.shop_id is not distinct from private.current_shop_id()
         else coalesce(private.platform_admin_role() in ('engineer', 'super_admin'), false) end) then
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

alter table public.ai_admin_changes drop constraint ai_admin_changes_action_check;
alter table public.ai_admin_changes add constraint ai_admin_changes_action_check check (action in ('switch', 'hold', 'budget', 'prompt'));

create function private.admin_prompt_create(p_task text, p_kind text, p_content text, p_schema_key text, p_reason text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  perform private.platform_admin_require(array['engineer', 'super_admin']);
  insert into public.prompt_versions (scope_type, shop_id, task, agent_kind, content, output_schema_key)
    values ('platform', null, p_task, p_kind, p_content, p_schema_key) returning id into v_id;
  perform private.ai_admin_log('prompt', v_id::text, jsonb_build_object('step', 'create', 'task', p_task, 'kind', p_kind), p_reason);
  return v_id;
end
$$;

-- One function for every change after creation. A shop's prompt is "not found" here: staff never edit a merchant's text.
create function private.admin_prompt_change(p_id uuid, p_action text, p_content text, p_reason text)
returns text language plpgsql security definer set search_path = ''
as $$
declare v public.prompt_versions%rowtype; v_run uuid;
begin
  perform private.platform_admin_require(array['engineer', 'super_admin']);
  select * into v from public.prompt_versions where id = p_id and scope_type = 'platform' for update;
  if not found then raise exception 'not found' using errcode = 'CD071'; end if;
  if p_action = 'edit' then
    if v.status <> 'draft' or p_content is null then raise exception 'only the text of a draft can be edited' using errcode = 'CD067'; end if;
    update public.prompt_versions set content = p_content where id = p_id;
  elsif p_action = 'submit' then
    update public.prompt_versions set status = 'evaluating' where id = p_id;
  elsif p_action = 'revise' then
    update public.prompt_versions set status = 'draft' where id = p_id;
  elsif p_action = 'approve' then
    -- Only the NEWEST run since the version was sent counts.
    select case when r.outcome = 'passed' then r.id end into v_run from public.prompt_eval_runs r
      where r.prompt_version_id = p_id and r.created_at >= v.updated_at order by r.created_at desc limit 1;
    if v_run is null then raise exception 'approval needs a passed evaluation run' using errcode = 'CD035'; end if;
    update public.prompt_versions set status = 'approved', eval_run_id = v_run, approved_by = private.current_user_id(), approved_at = now() where id = p_id;
  elsif p_action = 'activate' then
    update public.prompt_versions set status = 'active' where id = p_id;
  elsif p_action = 'retire' then
    update public.prompt_versions set status = 'retired', retired_reason = left(btrim(p_reason), 300) where id = p_id;
  else
    raise exception 'unknown action' using errcode = 'CD067';
  end if;
  perform private.ai_admin_log('prompt', p_id::text, jsonb_build_object('step', p_action), p_reason);
  return (select status from public.prompt_versions where id = p_id);
end
$$;

create function private.admin_prompt_list()
returns jsonb language plpgsql security definer stable set search_path = ''
as $$
begin
  perform private.platform_admin_require(array['support', 'engineer', 'super_admin']);
  return coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'task', v.task, 'agent_kind', v.agent_kind, 'version', v.version, 'status', v.status,
      'output_schema_key', v.output_schema_key, 'updated_at', v.updated_at) order by v.task, v.agent_kind, v.version desc)
    from (select * from public.prompt_versions where scope_type = 'platform' order by updated_at desc limit 200) v), '[]'::jsonb);
end
$$;

create function private.admin_prompt_get(p_id uuid)
returns jsonb language plpgsql security definer stable set search_path = ''
as $$
declare v_out jsonb;
begin
  perform private.platform_admin_require(array['support', 'engineer', 'super_admin']);
  select jsonb_build_object('id', v.id, 'task', v.task, 'agent_kind', v.agent_kind, 'version', v.version, 'status', v.status, 'output_schema_key', v.output_schema_key,
      'updated_at', v.updated_at, 'content', v.content,
      'runs', coalesce((select jsonb_agg(jsonb_build_object('outcome', r.outcome, 'cases_total', r.cases_total, 'cases_passed', r.cases_passed,
                'score_milli', r.score_milli, 'threshold_milli', r.threshold_milli, 'error_reason', r.error_reason, 'created_at', r.created_at) order by r.created_at desc)
              from (select * from public.prompt_eval_runs where prompt_version_id = v.id order by created_at desc limit 20) r), '[]'::jsonb))
    into v_out from public.prompt_versions v where v.id = p_id and v.scope_type = 'platform';
  if v_out is null then raise exception 'not found' using errcode = 'CD071'; end if;
  return v_out;
end
$$;

-- The worker: one waiting platform version at a time. "Waiting" = sent, and no run since it was sent.
create function private.worker_prompt_eval_next()
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if private.current_actor_type() <> 'system' then
    raise exception 'prompt evaluation is run by the system only' using errcode = 'CD060';
  end if;
  return (select jsonb_build_object('id', v.id, 'task', v.task, 'content', v.content, 'output_schema_key', v.output_schema_key)
    from public.prompt_versions v
    where v.scope_type = 'platform' and v.status = 'evaluating'
      and not exists (select 1 from public.prompt_eval_runs r where r.prompt_version_id = v.id and r.created_at >= v.updated_at)
    order by v.updated_at limit 1);
end
$$;

create function private.worker_prompt_eval_start(p_version uuid, p_set_key text, p_set_hash text, p_threshold integer)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  if private.current_actor_type() <> 'system' then
    raise exception 'prompt evaluation is run by the system only' using errcode = 'CD060';
  end if;
  insert into public.prompt_eval_runs (prompt_version_id, scope_type, shop_id, content_hash, eval_set_key, eval_set_hash, threshold_milli, created_at)
    select v.id, 'platform', null, v.content_hash, p_set_key, p_set_hash, p_threshold, clock_timestamp()
    from public.prompt_versions v where v.id = p_version and v.scope_type = 'platform' and v.status = 'evaluating'
    returning id into v_id;
  return v_id;
end
$$;

create function private.worker_prompt_eval_finish(p_run uuid, p_outcome text, p_total integer, p_passed integer, p_score integer, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if private.current_actor_type() <> 'system' then
    raise exception 'prompt evaluation is run by the system only' using errcode = 'CD060';
  end if;
  update public.prompt_eval_runs set outcome = p_outcome, cases_total = p_total, cases_passed = p_passed, score_milli = p_score, error_reason = p_reason, finished_at = now()
    where id = p_run and scope_type = 'platform' and outcome = 'pending';
  if not found then raise exception 'evaluation run is not pending' using errcode = 'CD032'; end if;
end
$$;

revoke all on function private.admin_prompt_create(text, text, text, text, text), private.admin_prompt_change(uuid, text, text, text), private.admin_prompt_list(), private.admin_prompt_get(uuid), private.worker_prompt_eval_next(), private.worker_prompt_eval_start(uuid, text, text, integer), private.worker_prompt_eval_finish(uuid, text, integer, integer, integer, text) from public;
grant execute on function private.admin_prompt_create(text, text, text, text, text), private.admin_prompt_change(uuid, text, text, text), private.admin_prompt_list(), private.admin_prompt_get(uuid) to app_api;
grant execute on function private.worker_prompt_eval_next(), private.worker_prompt_eval_start(uuid, text, text, integer), private.worker_prompt_eval_finish(uuid, text, integer, integer, integer, text) to app_worker;
