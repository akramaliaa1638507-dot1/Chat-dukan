-- Phase 137 (old name 39B, part 8; migration 55): the assistant ASKS FOR A PERSON on a conversation (docs/05 section 8.3, bounded write, level 2). Forward-only. Written without a database: NOT run yet.
-- What it does: in ONE step the database function sets the conversation to "needs a person" (status `pending_merchant`) and "a human is answering" (ai_mode `human`, so the assistant stops replying),
-- and stores the reason as a note of kind `handoff` (table `ai_notes` of migration 54, which gets a `kind` column). It never sends a message, never closes or reopens a conversation, never assigns it and
-- never turns the assistant back on: only a person does that, with the existing conversation update route.
-- The cap (`p_max_per_day`) is the limit a person set on the grant (`max_handoffs_per_day`); the function counts the handoffs of the last 24 hours, so a retried or double fired run cannot pass it.
-- Migration 54's `ai_add_note` is replaced so that its own daily cap counts only plain notes (kind `note`), not handoffs.
-- SQLSTATE: CD137 the agent or the run is not of this shop, CD138 the daily cap is reached, CD139 the conversation is closed, P0002 no such conversation, 42501 not an AI run, 22023 the cap is not a whole number from 1.

alter table public.ai_notes add column kind text not null default 'note' check (kind in ('note', 'handoff'));
create index ai_notes_handoff_day_idx on public.ai_notes (shop_id, created_at desc) where kind = 'handoff';

create or replace function private.ai_add_note(p_conversation_id uuid, p_text text, p_max_per_day integer, p_agent_id uuid, p_run_id uuid)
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
  if (select count(*) from public.ai_notes n where n.shop_id = v_shop and n.kind = 'note' and n.created_at >= now() - interval '1 day') >= p_max_per_day then
    raise exception 'the daily note limit is reached' using errcode = 'CD138';
  end if;
  insert into public.ai_notes (shop_id, conversation_id, agent_id, run_id, text, kind) values (v_shop, p_conversation_id, p_agent_id, p_run_id, p_text, 'note') returning id into v_id;
  return query select v_id, true;
end $$;

-- The handoff. Asking again while the conversation already waits for a person (ai_mode `human`) changes nothing and returns created = false; so does the same run repeating the same reason.
create function private.ai_request_human(p_conversation_id uuid, p_reason text, p_max_per_day integer, p_agent_id uuid, p_run_id uuid)
returns table (handoff_id uuid, created boolean)
language plpgsql security definer
set search_path = ''
as $$
declare
  v_shop uuid := private.ai_report_shop(1);
  v_conv record;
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
  select c.status, c.ai_mode into v_conv from public.conversations c where c.shop_id = v_shop and c.id = p_conversation_id for update;
  if not found then
    raise exception 'no such conversation' using errcode = 'P0002';
  end if;
  if v_conv.status = 'closed' then
    raise exception 'the conversation is closed' using errcode = 'CD139';
  end if;
  select n.id into v_existing from public.ai_notes n where n.shop_id = v_shop and n.run_id = p_run_id and n.conversation_id = p_conversation_id and n.kind = 'handoff' and md5(n.text) = md5(p_reason);
  if found then
    return query select v_existing, false;
    return;
  end if;
  if v_conv.ai_mode = 'human' then
    -- Already waiting for a person: no second banner, no second count.
    select n.id into v_existing from public.ai_notes n where n.shop_id = v_shop and n.conversation_id = p_conversation_id and n.kind = 'handoff' order by n.created_at desc, n.id desc limit 1;
    if found then
      return query select v_existing, false;
      return;
    end if;
  end if;
  if (select count(*) from public.ai_notes n where n.shop_id = v_shop and n.kind = 'handoff' and n.created_at >= now() - interval '1 day') >= p_max_per_day then
    raise exception 'the daily handoff limit is reached' using errcode = 'CD138';
  end if;
  insert into public.ai_notes (shop_id, conversation_id, agent_id, run_id, text, kind) values (v_shop, p_conversation_id, p_agent_id, p_run_id, p_reason, 'handoff') returning id into v_id;
  update public.conversations set status = 'pending_merchant', ai_mode = 'human' where shop_id = v_shop and id = p_conversation_id;
  return query select v_id, true;
end $$;
revoke all on function private.ai_request_human(uuid, text, integer, uuid, uuid) from public;
grant execute on function private.ai_request_human(uuid, text, integer, uuid, uuid) to app_worker;
