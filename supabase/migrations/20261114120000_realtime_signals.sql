-- Phase 20, migration 18: live signals for the inbox (Supabase Realtime "Broadcast from Database", private channels).
-- Forward-only. Written without a database or the Supabase CLI: NOT run. Needs the `realtime` schema of Supabase (the CLI and hosted
-- projects have it). It does not fail on a database without it: signals are skipped and the policy is not created.
--
-- What it does: when a message is stored, a conversation changes (status, AI mode, assignment, unread count) or a customer changes,
-- ONE small signal is sent on the channel `shop:<shop id>:inbox`. The signal holds only a kind and an id, never a name, a phone number
-- or message text. The screens react by asking the API again, so every permission and privacy rule of the API still applies.
-- Who may listen: a signed-in member of that shop WITH conversations.read (policy on realtime.messages). Nobody can send from a client.
-- A signal is best effort: if sending fails the business change still commits, and the screens keep a slow poll as a safety net.

-- ---------------------------------------------------------------- 1. sending (runs as the migration role: the backend roles cannot call realtime.send)

create function private.signal_inbox(p_shop uuid, p_kind text, p_id uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform realtime.send(
    jsonb_build_object('kind', p_kind, 'id', p_id),
    'changed',
    'shop:' || p_shop::text || ':inbox',
    true
  );
exception when others then
  -- Never block a message or an inbox change because the live channel is down or missing.
  null;
end
$$;
revoke all on function private.signal_inbox(uuid, text, uuid) from public;

create function private.signal_inbox_message() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  perform private.signal_inbox(new.shop_id, 'message', new.conversation_id);
  return null;
end
$$;
revoke all on function private.signal_inbox_message() from public;

create function private.signal_inbox_conversation() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  perform private.signal_inbox(new.shop_id, 'conversation', new.id);
  return null;
end
$$;
revoke all on function private.signal_inbox_conversation() from public;

create function private.signal_inbox_customer() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  perform private.signal_inbox(new.shop_id, 'customer', new.id);
  return null;
end
$$;
revoke all on function private.signal_inbox_customer() from public;

-- One signal per stored message. The unread counter and inbox order of the conversation change in the same statement (trigger
-- messages_after_insert), which sends a second signal: the screens wait a moment and ask once.
create trigger messages_signal after insert on public.messages
  for each row execute function private.signal_inbox_message();

-- Only changes a screen shows. `unread_count` and `last_message_at` are included because the list is ordered and badged by them.
create trigger conversations_signal after update on public.conversations
  for each row
  when (old.status is distinct from new.status
     or old.ai_mode is distinct from new.ai_mode
     or old.assigned_membership_id is distinct from new.assigned_membership_id
     or old.unread_count is distinct from new.unread_count
     or old.last_message_at is distinct from new.last_message_at)
  execute function private.signal_inbox_conversation();

create trigger conversations_signal_insert after insert on public.conversations
  for each row execute function private.signal_inbox_conversation();

create trigger customers_signal after insert or update of display_name, phone_e164, email, anonymized_at on public.customers
  for each row execute function private.signal_inbox_customer();

-- ---------------------------------------------------------------- 2. listening

-- Topic must be exactly shop:<uuid>:inbox. The check is a function so the uuid is only cast after the shape is proven (SQL does not
-- promise the order of AND parts in a policy).
create function private.can_listen_inbox(p_topic text) returns boolean
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if p_topic is null or p_topic !~ '^shop:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:inbox$' then
    return false;
  end if;
  return private.has_permission(substring(p_topic from 6 for 36)::uuid, 'conversations.read');
end
$$;
revoke all on function private.can_listen_inbox(text) from public;
grant execute on function private.can_listen_inbox(text) to authenticated;

do $$
begin
  if to_regclass('realtime.messages') is null then
    raise notice 'realtime.messages not found: the listening policy was NOT created (no Supabase Realtime here)';
    return;
  end if;
  -- Receiving a broadcast = selecting from realtime.messages. There is deliberately NO insert policy: a client cannot send.
  execute $p$
    create policy inbox_signals_receive on realtime.messages for select to authenticated
    using (extension = 'broadcast' and private.can_listen_inbox((select realtime.topic())))
  $p$;
end
$$;
