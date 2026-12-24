-- Phase 33B-1: the threads and messages of the MERCHANT ASSISTANT (migration 33). Forward-only. Written without a database: NOT run yet.
-- Only the TABLES, their rules and one helper function. The routes, the `assistant.turn` job and the chat screens come in 33B-2 and 33B-3;
-- nothing writes here yet.
--
-- ai_assistant_threads: one conversation of ONE person with the assistant of ONE shop. A thread is PRIVATE to its owner (`user_id`): other
--   members of the same shop never see it, not even an owner of the shop (a question to the assistant can be personal, and the thread may
--   quote what the assistant said from data this person was allowed to see). The shop's agent is copied and checked (`merchant_assistant`
--   of the same shop). Identity never changes: the API may update only `title` and `status`. The owner may delete a thread (its messages go with it).
-- ai_assistant_messages: the messages of a thread, APPEND ONLY (no update, no delete except with the thread or the shop).
--   * `role = 'user'`: written by the API, as the signed-in owner of the thread, who must be an active member of the shop with `ai.use`.
--   * `role = 'assistant'`: written by the worker (actor `system` or `ai`) after a run. `run_id` is the run that answered.
--   * `seq` is 1, 2, 3 without gaps (trigger), `unique (thread_id, client_key)` makes a repeated send of the same message a no-op for the API.
--   * Text only (4000 characters): no files here. The text of a message is personal data of the member (docs/03 section 8).
-- Scope: shop only. `shop_id` is copied from the thread and checked, so row policies need no join for the worker.

-- ---------------------------------------------------------------- helper

-- The permissions of a person in a shop, or NULL when the person is not an ACTIVE member of that shop. Security definer, because the worker
-- has no right on the memberships tables. It answers about the person and shop it is asked for and about nothing else.
create function private.member_permissions(p_shop uuid, p_user uuid) returns text[]
language sql stable security definer
set search_path = ''
as $$
  select case when exists (select 1 from public.memberships m where m.shop_id = p_shop and m.user_id = p_user and m.status = 'active')
    then coalesce((
      select array_agg(rp.permission_key order by rp.permission_key)
      from public.memberships m
      join public.role_permissions rp on rp.role_id = m.role_id
      where m.shop_id = p_shop and m.user_id = p_user and m.status = 'active'
    ), '{}'::text[])
    else null end
$$;
revoke all on function private.member_permissions(uuid, uuid) from public;
grant execute on function private.member_permissions(uuid, uuid) to app_api, app_worker;

-- ---------------------------------------------------------------- tables

create table public.ai_assistant_threads (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  agent_id uuid not null references public.ai_agents (id) on delete cascade,
  user_id uuid not null references public.profiles (user_id) on delete cascade,
  title text check (title is null or char_length(title) between 1 and 120),
  status text not null default 'open' check (status in ('open', 'archived')),
  created_at timestamptz not null default now()
);
create index ai_assistant_threads_owner on public.ai_assistant_threads (shop_id, user_id, created_at desc);

create table public.ai_assistant_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.ai_assistant_threads (id) on delete cascade,
  shop_id uuid not null references public.shops (id) on delete cascade,
  seq int not null check (seq between 1 and 500),
  role text not null check (role in ('user', 'assistant')),
  text text not null check (char_length(text) between 1 and 4000),
  run_id uuid references public.ai_agent_runs (id) on delete set null,
  client_key text check (client_key is null or char_length(client_key) between 1 and 100),
  created_at timestamptz not null default now(),
  constraint ai_assistant_messages_thread_seq unique (thread_id, seq),
  constraint ai_assistant_messages_client_key unique (thread_id, client_key),
  constraint ai_assistant_messages_run_only_assistant check (run_id is null or role = 'assistant'),
  constraint ai_assistant_messages_key_only_user check (client_key is null or role = 'user')
);

-- A run answers once: a repeated finish of the same run cannot store a second answer.
create unique index ai_assistant_messages_one_answer_per_run on public.ai_assistant_messages (run_id) where run_id is not null;

-- ---------------------------------------------------------------- guards

-- A thread is started by the API, by the signed-in person for themselves, an active member of the shop with `ai.use`, on the merchant assistant of that shop.
create function private.ai_assistant_threads_insert_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_kind text;
  v_shop uuid;
  v_perms text[];
begin
  if private.current_actor_type() <> 'user' or private.current_user_id() is distinct from new.user_id then
    raise exception 'a thread is started by its owner' using errcode = 'CD030';
  end if;
  select a.kind, a.shop_id into v_kind, v_shop from public.ai_agents a where a.id = new.agent_id;
  if not found or v_kind <> 'merchant_assistant' or v_shop is distinct from new.shop_id then
    raise exception 'the thread does not match a merchant assistant of this shop' using errcode = 'CD032';
  end if;
  v_perms := private.member_permissions(new.shop_id, new.user_id);
  if v_perms is null or not ('ai.use' = any (v_perms)) then
    raise exception 'the owner of a thread must be an active member with ai.use' using errcode = 'CD033';
  end if;
  return new;
end
$$;

-- A message is added to an OPEN thread of the same shop, with the next number. A user message comes from the API as the owner of the thread
-- (still an active member with ai.use); an assistant message comes from the backend (a job or an agent run), never from a user.
create function private.ai_assistant_messages_insert_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_shop uuid;
  v_owner uuid;
  v_status text;
  v_last int;
  v_perms text[];
begin
  select t.shop_id, t.user_id, t.status into v_shop, v_owner, v_status from public.ai_assistant_threads t where t.id = new.thread_id;
  if not found or v_shop <> new.shop_id then
    raise exception 'the message does not match its thread' using errcode = 'CD032';
  end if;
  if v_status <> 'open' then
    raise exception 'an archived thread takes no more messages' using errcode = 'CD035';
  end if;
  if new.role = 'user' then
    if private.current_actor_type() <> 'user' or private.current_user_id() is distinct from v_owner then
      raise exception 'only the owner of a thread writes its user messages' using errcode = 'CD030';
    end if;
    v_perms := private.member_permissions(v_shop, v_owner);
    if v_perms is null or not ('ai.use' = any (v_perms)) then
      raise exception 'the owner of a thread must be an active member with ai.use' using errcode = 'CD033';
    end if;
  elsif private.current_actor_type() not in ('system', 'ai') then
    raise exception 'only the backend writes the answers of the assistant' using errcode = 'CD031';
  end if;
  select coalesce(max(m.seq), 0) into v_last from public.ai_assistant_messages m where m.thread_id = new.thread_id;
  if new.seq <> v_last + 1 then
    raise exception 'messages are numbered one after the other' using errcode = 'CD034';
  end if;
  return new;
end
$$;

create trigger ai_assistant_threads_insert_guard before insert on public.ai_assistant_threads
  for each row execute function private.ai_assistant_threads_insert_guard();
create trigger ai_assistant_messages_insert_guard before insert on public.ai_assistant_messages
  for each row execute function private.ai_assistant_messages_insert_guard();

-- ---------------------------------------------------------------- rights and row security

alter table public.ai_assistant_threads enable row level security;
alter table public.ai_assistant_messages enable row level security;

revoke all on public.ai_assistant_threads, public.ai_assistant_messages from public, anon, authenticated, app_api, app_worker, app_platform_ai;

-- The API: a person's own threads (read, start, rename, archive, delete) and the messages of those threads (read, add their own).
-- The worker: reads threads and messages of the shop of its transaction, and adds the answers. Nobody updates or deletes a message.
grant select, insert, delete on public.ai_assistant_threads to app_api;
grant update (title, status) on public.ai_assistant_threads to app_api;
grant select on public.ai_assistant_threads to app_worker;
grant select, insert on public.ai_assistant_messages to app_api;
grant select, insert on public.ai_assistant_messages to app_worker;

create policy ai_assistant_threads_owner on public.ai_assistant_threads for all to app_api
  using (shop_id = private.current_shop_id() and user_id = private.current_user_id())
  with check (shop_id = private.current_shop_id() and user_id = private.current_user_id());
create policy ai_assistant_threads_worker_read on public.ai_assistant_threads for select to app_worker
  using (shop_id = private.current_shop_id());
create policy ai_assistant_messages_owner on public.ai_assistant_messages for all to app_api
  using (shop_id = private.current_shop_id() and exists (select 1 from public.ai_assistant_threads t where t.id = thread_id and t.user_id = private.current_user_id()))
  with check (shop_id = private.current_shop_id() and exists (select 1 from public.ai_assistant_threads t where t.id = thread_id and t.user_id = private.current_user_id()));
create policy ai_assistant_messages_worker on public.ai_assistant_messages for all to app_worker
  using (shop_id = private.current_shop_id())
  with check (shop_id = private.current_shop_id());
