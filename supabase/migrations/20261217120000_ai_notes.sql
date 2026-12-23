-- Phase 134 (old name 39B, part 5; migration 54): INTERNAL NOTES of the merchant AI on a conversation (docs/05 section 8.3, bounded write, level 2; table `ai_notes` of docs/01). Forward-only. Written without a database: NOT run yet.
-- A note is a short text the assistant leaves on ONE conversation for the shop's people. It is never sent to the customer, never changes the conversation, and the model decides nothing else.
-- The table has NO insert or update right for any application role: the only way in is the function below, run by an AI run of the shop (granted to `app_worker` only). The daily cap
-- (`p_max_per_day`) is the limit a person set on the grant; the function enforces it by counting the notes of the last 24 hours, so a double fired or retried run cannot pass it.
-- A person reads notes through the backend (routes and screen: a later phase). The worker may read and delete only inside a privacy request (export and erase of a customer).
-- SQLSTATE: CD137 the agent or the run is not of this shop, CD138 the daily cap is reached, P0002 no such conversation, 42501 not an AI run, 22023 the cap is not a whole number from 1.

create table public.ai_notes (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  conversation_id uuid not null,
  agent_id uuid not null references public.ai_agents (id) on delete cascade,
  run_id uuid not null references public.ai_agent_runs (id) on delete cascade,
  -- Written by the model. Shown to a person as "the assistant noted"; never used by the backend to decide anything.
  text text not null check (char_length(text) between 1 and 1000),
  created_at timestamptz not null default now(),
  constraint ai_notes_conversation_fk foreign key (shop_id, conversation_id) references public.conversations (shop_id, id) on delete cascade
);
-- Supabase gives new tables rights to every role by default: take them all away first, then grant only what is needed below.
revoke all on public.ai_notes from public, anon, authenticated, app_api, app_worker, app_platform_ai;
create index ai_notes_conversation_idx on public.ai_notes (shop_id, conversation_id, created_at desc);
create index ai_notes_shop_day_idx on public.ai_notes (shop_id, created_at desc);
-- The same run writing the same text on the same conversation twice is one note.
create unique index ai_notes_one_per_run_text on public.ai_notes (run_id, conversation_id, md5(text));

alter table public.ai_notes enable row level security;
-- The backend checks the permission of the person (like the conversations); the database keeps the shop wall.
create policy ai_notes_api_read on public.ai_notes for select to app_api using (shop_id = private.current_shop_id());
grant select on public.ai_notes to app_api;
create policy ai_notes_privacy_read on public.ai_notes for select to app_worker
  using (shop_id = private.current_shop_id() and current_setting('app.privacy_request', true) = 'on');
create policy ai_notes_privacy_delete on public.ai_notes for delete to app_worker
  using (shop_id = private.current_shop_id() and current_setting('app.privacy_request', true) = 'on');
grant select, delete on public.ai_notes to app_worker;

-- The note. Repeating it (same run, same conversation, same text) returns the note that exists (created = false) and does not count against the cap again.
create function private.ai_add_note(p_conversation_id uuid, p_text text, p_max_per_day integer, p_agent_id uuid, p_run_id uuid)
returns table (note_id uuid, created boolean)
language plpgsql security definer
set search_path = ''
as $$
declare
  v_shop uuid := private.ai_report_shop(1);
  v_existing uuid;
  v_id uuid;
begin
  if p_max_per_day is null or p_max_per_day < 1 then
    raise exception 'the daily cap must be a whole number from 1' using errcode = '22023';
  end if;
  if not exists (select 1 from public.ai_agents a where a.id = p_agent_id and a.shop_id = v_shop)
     or not exists (select 1 from public.ai_agent_runs r where r.id = p_run_id and r.shop_id = v_shop and r.agent_id = p_agent_id) then
    raise exception 'the agent or the run is not of this shop' using errcode = 'CD137';
  end if;
  if not exists (select 1 from public.conversations c where c.shop_id = v_shop and c.id = p_conversation_id) then
    raise exception 'no such conversation' using errcode = 'P0002';
  end if;
  select n.id into v_existing from public.ai_notes n where n.shop_id = v_shop and n.run_id = p_run_id and n.conversation_id = p_conversation_id and md5(n.text) = md5(p_text);
  if found then
    return query select v_existing, false;
    return;
  end if;
  if (select count(*) from public.ai_notes n where n.shop_id = v_shop and n.created_at >= now() - interval '1 day') >= p_max_per_day then
    raise exception 'the daily note limit is reached' using errcode = 'CD138';
  end if;
  insert into public.ai_notes (shop_id, conversation_id, agent_id, run_id, text) values (v_shop, p_conversation_id, p_agent_id, p_run_id, p_text) returning id into v_id;
  return query select v_id, true;
end $$;
revoke all on function private.ai_add_note(uuid, text, integer, uuid, uuid) from public;
grant execute on function private.ai_add_note(uuid, text, integer, uuid, uuid) to app_worker;
