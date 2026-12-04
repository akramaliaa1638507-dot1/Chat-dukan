-- Phase 86 (old name 33C-3b-3), migration 38: live signals for action proposals (Supabase Realtime "Broadcast from Database", private channel).
-- Forward-only. Written without a database or the Supabase CLI: NOT run. Needs the `realtime` schema of Supabase. It does not fail on a database
-- without it: signals are skipped and the policy is not created (same as migration 18).
--
-- What it does: when a proposal is created, or its state changes (approved, rejected, cancelled, executing, executed, failed, expired), ONE small
-- signal is sent on the channel `shop:<shop id>:proposals`. The signal holds only a kind and an id, never a tool key, a summary or an input.
-- The approval inbox (phases 87 and 88) reacts by asking the API again, so every permission rule of the API still applies.
-- Who may listen: a signed-in member of that shop WITH `ai.use` (the permission that reads proposals through the API, docs/05 section 7.2b).
-- Nobody can send from a client. A signal is best effort: if sending fails the business change still commits, and the screens keep a slow poll.
-- The sweep (migration 37), the execution (33C-3b-1) and the decisions all change `status`, so they all signal with no extra code.

create function private.signal_proposals(p_shop uuid, p_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform realtime.send(
    jsonb_build_object('kind', 'proposal', 'id', p_id),
    'changed',
    'shop:' || p_shop::text || ':proposals',
    true
  );
exception when others then
  -- Never block a decision, an execution or a sweep because the live channel is down or missing.
  null;
end
$$;
revoke all on function private.signal_proposals(uuid, uuid) from public;

create function private.signal_proposal_row() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  perform private.signal_proposals(new.shop_id, new.id);
  return null;
end
$$;
revoke all on function private.signal_proposal_row() from public;

create trigger ai_action_proposals_signal_insert after insert on public.ai_action_proposals
  for each row execute function private.signal_proposal_row();

-- Only a change of state is shown on a screen (the other columns cannot change after the insert, see the update guard of migration 36).
create trigger ai_action_proposals_signal_update after update on public.ai_action_proposals
  for each row when (old.status is distinct from new.status)
  execute function private.signal_proposal_row();

-- Topic must be exactly shop:<uuid>:proposals. A function, so the uuid is only cast after the shape is proven.
create function private.can_listen_proposals(p_topic text) returns boolean
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if p_topic is null or p_topic !~ '^shop:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:proposals$' then
    return false;
  end if;
  return private.has_permission(substring(p_topic from 6 for 36)::uuid, 'ai.use');
end
$$;
revoke all on function private.can_listen_proposals(text) from public;
grant execute on function private.can_listen_proposals(text) to authenticated;

do $$
begin
  if to_regclass('realtime.messages') is null then
    raise notice 'realtime.messages not found: the listening policy was NOT created (no Supabase Realtime here)';
    return;
  end if;
  -- Receiving a broadcast = selecting from realtime.messages. There is deliberately NO insert policy: a client cannot send.
  execute $p$
    create policy proposal_signals_receive on realtime.messages for select to authenticated
    using (extension = 'broadcast' and private.can_listen_proposals((select realtime.topic())))
  $p$;
end
$$;
