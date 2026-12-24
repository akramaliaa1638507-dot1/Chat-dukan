-- Phase 141 (old name 39B, part 11; migration 57): FOLLOW-UP TASKS of the merchant AI on a conversation (docs/05 section 8.3, bounded write, level 2). Forward-only. Written without a database: NOT run yet.
-- A task is a short to-do the assistant sets for the shop's people, tied to ONE conversation, with an optional due time ("Call Ali about the refund, tomorrow 10:00"). It is never sent to the customer and changes nothing else.
-- Rights: the table has NO insert right and NO delete right for any application role (except the worker inside a privacy request). The only way in is the function below, run by an AI run of the shop (worker only).
-- A person (through the backend, a later phase) may read tasks and may move a task from `open` to `done` once (the policy allows only that change, on the columns status, done_at and done_by); nobody reopens or edits a task.
-- The cap (`p_max_per_day`) is the limit a person set on the grant (`max_followups_per_day`); the function counts the tasks created in the last 24 hours. One conversation holds at most 20 open tasks.
-- SQLSTATE: CD137 the agent or the run is not of this shop, CD138 the daily cap is reached, CD143 the conversation already has 20 open tasks, P0002 no such conversation, 42501 not an AI run, 22023 the cap or the due time is not valid, 23514 an empty or long title.

create table public.followup_tasks (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  conversation_id uuid not null,
  agent_id uuid not null references public.ai_agents (id) on delete cascade,
  run_id uuid not null references public.ai_agent_runs (id) on delete cascade,
  -- Written by the model. Shown to a person as "the assistant set"; never used by the backend to decide anything.
  title text not null check (char_length(btrim(title)) between 1 and 200),
  due_at timestamptz,
  status text not null default 'open' check (status in ('open', 'done')),
  done_at timestamptz,
  -- The person who marked it done. Emptied if that person's profile goes.
  done_by uuid references public.profiles (user_id) on delete set null,
  created_at timestamptz not null default now(),
  constraint followup_tasks_done_matches_status check ((status = 'done') = (done_at is not null)),
  constraint followup_tasks_conversation_fk foreign key (shop_id, conversation_id) references public.conversations (shop_id, id) on delete cascade
);
-- Supabase gives new tables rights to every role by default: take them all away first, then grant only what is needed below.
revoke all on public.followup_tasks from public, anon, authenticated, app_api, app_worker, app_platform_ai;
create index followup_tasks_conversation_idx on public.followup_tasks (shop_id, conversation_id, status, created_at desc);
create index followup_tasks_shop_day_idx on public.followup_tasks (shop_id, created_at desc);
create index followup_tasks_open_due_idx on public.followup_tasks (shop_id, due_at nulls last, created_at) where status = 'open';
-- The same run setting the same title on the same conversation twice is one task.
create unique index followup_tasks_one_per_run_title on public.followup_tasks (run_id, conversation_id, md5(title));

alter table public.followup_tasks enable row level security;
-- The backend checks the permission of the person (like the conversations); the database keeps the shop wall.
create policy followup_tasks_api_read on public.followup_tasks for select to app_api using (shop_id = private.current_shop_id());
-- Done once: only an open task can become done, nothing else about it changes.
create policy followup_tasks_api_done on public.followup_tasks for update to app_api
  using (shop_id = private.current_shop_id() and status = 'open')
  with check (shop_id = private.current_shop_id() and status = 'done');
grant select on public.followup_tasks to app_api;
grant update (status, done_at, done_by) on public.followup_tasks to app_api;
create policy followup_tasks_privacy_read on public.followup_tasks for select to app_worker
  using (shop_id = private.current_shop_id() and current_setting('app.privacy_request', true) = 'on');
create policy followup_tasks_privacy_delete on public.followup_tasks for delete to app_worker
  using (shop_id = private.current_shop_id() and current_setting('app.privacy_request', true) = 'on');
grant select, delete on public.followup_tasks to app_worker;

-- The task. Repeating it (same run, conversation and title) returns the task that exists (created = false) and does not count against the cap again.
create function private.ai_create_followup(p_conversation_id uuid, p_title text, p_due_at timestamptz, p_max_per_day integer, p_agent_id uuid, p_run_id uuid)
returns table (task_id uuid, created boolean)
language plpgsql security definer
set search_path = ''
as $$
declare
  v_shop uuid := private.ai_report_shop(1);
  v_existing uuid;
  v_id uuid;
  v_title text := btrim(p_title);
begin
  if p_max_per_day is null or p_max_per_day < 1 then
    raise exception 'the daily cap must be a whole number from 1' using errcode = '22023';
  end if;
  if p_due_at is not null and (p_due_at < now() - interval '5 minutes' or p_due_at > now() + interval '366 days') then
    raise exception 'the due time must be from now to one year ahead' using errcode = '22023';
  end if;
  if v_title is null or char_length(v_title) < 1 or char_length(v_title) > 200 then
    raise exception 'the title must be 1 to 200 characters' using errcode = '23514';
  end if;
  if not exists (select 1 from public.ai_agents a where a.id = p_agent_id and a.shop_id = v_shop)
     or not exists (select 1 from public.ai_agent_runs r where r.id = p_run_id and r.shop_id = v_shop and r.agent_id = p_agent_id) then
    raise exception 'the agent or the run is not of this shop' using errcode = 'CD137';
  end if;
  if not exists (select 1 from public.conversations c where c.shop_id = v_shop and c.id = p_conversation_id) then
    raise exception 'no such conversation' using errcode = 'P0002';
  end if;
  select t.id into v_existing from public.followup_tasks t where t.shop_id = v_shop and t.run_id = p_run_id and t.conversation_id = p_conversation_id and md5(t.title) = md5(v_title);
  if found then
    return query select v_existing, false;
    return;
  end if;
  if (select count(*) from public.followup_tasks t where t.shop_id = v_shop and t.created_at >= now() - interval '1 day') >= p_max_per_day then
    raise exception 'the daily follow-up limit is reached' using errcode = 'CD138';
  end if;
  if (select count(*) from public.followup_tasks t where t.shop_id = v_shop and t.conversation_id = p_conversation_id and t.status = 'open') >= 20 then
    raise exception 'this conversation already has 20 open follow-ups' using errcode = 'CD143';
  end if;
  insert into public.followup_tasks (shop_id, conversation_id, agent_id, run_id, title, due_at) values (v_shop, p_conversation_id, p_agent_id, p_run_id, v_title, p_due_at) returning id into v_id;
  return query select v_id, true;
end $$;
revoke all on function private.ai_create_followup(uuid, text, timestamptz, integer, uuid, uuid) from public;
grant execute on function private.ai_create_followup(uuid, text, timestamptz, integer, uuid, uuid) to app_worker;
