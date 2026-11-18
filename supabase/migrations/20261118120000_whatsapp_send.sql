-- Phase 22C: sending on WhatsApp. Two small changes to `messages`, no new table.
--
-- 1. The worker may set `external_message_id` of an OUTGOING message once (the id Meta gives when it accepts the message). Until now only
--    the delivery columns could change. The guard trigger below enforces "once, outgoing only", and only the worker gets the column grant.
--    Without this id a later delivery or read report from Meta cannot be matched to the message.
-- 2. An index to find a message by that id inside one shop (status reports arrive with the id only).
--
-- The body of private.messages_guard() is the one of migration 17 with ONE added rule; everything else is unchanged.

create or replace function private.messages_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_rank constant jsonb := '{"queued":1,"sent":2,"delivered":3,"read":4}'::jsonb;
begin
  if new.shop_id <> old.shop_id or new.conversation_id <> old.conversation_id or new.direction <> old.direction
     or new.sender_type <> old.sender_type or new.text is distinct from old.text or new.media_id is distinct from old.media_id
     or new.created_at <> old.created_at then
    raise exception 'a message cannot be edited' using errcode = '23514';
  end if;
  if new.external_message_id is distinct from old.external_message_id
     and (old.direction <> 'out' or old.external_message_id is not null or new.external_message_id is null) then
    raise exception 'the external id of a message can only be set once, on an outgoing message' using errcode = '23514';
  end if;
  if new.delivery_status <> old.delivery_status then
    if old.direction = 'in' then
      raise exception 'an incoming message has no delivery status' using errcode = '23514';
    end if;
    if old.delivery_status in ('read', 'failed') then
      raise exception 'delivery of this message is final' using errcode = '23514';
    end if;
    if new.delivery_status <> 'failed' and (v_rank ->> new.delivery_status)::int <= (v_rank ->> old.delivery_status)::int then
      raise exception 'delivery can only move forward' using errcode = '23514';
    end if;
  end if;
  return new;
end
$$;

grant update (external_message_id) on public.messages to app_worker;

create index messages_by_external_id on public.messages (shop_id, external_message_id) where external_message_id is not null;
