-- Phase 22F-1 (migration 23): the database side of downloading customers' media. Nothing here downloads a file; it makes room for it.
--
-- 1. A PRIVATE storage bucket `customer-media`. No policy is created for it: the browser roles (anon, authenticated) get no access to
--    storage.objects, and only the backend and the worker, with the service-role key, read and write files (item 154, brief 22F).
--    The bucket is created only if the storage schema already exists when this migration runs; the storage client of 22F-2 creates the
--    bucket itself when it is missing, so the order in which Supabase starts its services does not matter.
-- 2. A message may get its media_id ONCE: an incoming message is stored first (with its text marker), the file is downloaded, the media
--    row is written and the message is pointed at it. Only the worker may do it, only from empty to a value, only for an incoming message.
-- 3. message_media gets the state `deleted` (the file is gone, the row stays as a record), a guard for the order of the states, and a
--    delete grant for the worker. A row may be deleted only after its file is gone. Only the system may record that a file is gone.
-- 4. private.list_shops_with_pending_media: the worker has to visit every shop that has files to delete (like private.list_shop_ids).

-- ---------------------------------------------------------------- 1. the bucket
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public) values ('customer-media', 'customer-media', false)
    on conflict (id) do update set public = false;
  end if;
end
$$;

-- ---------------------------------------------------------------- 2. media_id may be set once
create or replace function private.messages_guard() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_rank constant jsonb := '{"queued":1,"sent":2,"delivered":3,"read":4}'::jsonb;
begin
  if new.shop_id <> old.shop_id or new.conversation_id <> old.conversation_id or new.direction <> old.direction
     or new.sender_type <> old.sender_type or new.text is distinct from old.text
     or new.created_at <> old.created_at then
    raise exception 'a message cannot be edited' using errcode = '23514';
  end if;
  -- From migration 22C (kept when this function was replaced): the channel's id is set once, on an outgoing message.
  if new.external_message_id is distinct from old.external_message_id
     and (old.direction <> 'out' or old.external_message_id is not null or new.external_message_id is null) then
    raise exception 'the external id of a message can only be set once, on an outgoing message' using errcode = '23514';
  end if;
  -- The one exception: an incoming message may be pointed at its downloaded file, once.
  if new.media_id is distinct from old.media_id
     and not (old.media_id is null and new.media_id is not null and old.direction = 'in') then
    raise exception 'a message cannot be edited' using errcode = '23514';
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

-- Only the worker (the webhook handler runs as a job); the screens and the API never point a message at a file.
grant update (media_id) on public.messages to app_worker;

-- ---------------------------------------------------------------- 3. the state `deleted`
alter table public.message_media drop constraint if exists message_media_file_state_check;
alter table public.message_media add constraint message_media_file_state_check check (file_state in ('stored', 'pending_delete', 'deleted'));
alter table public.message_media drop constraint if exists message_media_state_time;
alter table public.message_media add constraint message_media_state_time check ((file_state in ('pending_delete', 'deleted')) = (delete_requested_at is not null));

-- stored -> pending_delete -> deleted, never back. `deleted` is written only by the system (the delete job), never by a person's request.
create function private.message_media_state_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.file_state <> old.file_state then
    if old.file_state = 'deleted' then
      raise exception 'the file is already deleted' using errcode = '23514';
    end if;
    if old.file_state = 'pending_delete' and new.file_state = 'stored' then
      raise exception 'a file marked for deletion cannot be kept again' using errcode = '23514';
    end if;
    if old.file_state = 'stored' and new.file_state = 'deleted' then
      raise exception 'mark the file for deletion first' using errcode = '23514';
    end if;
    if new.file_state = 'deleted' and private.current_actor_type() <> 'system' then
      raise exception 'only the system may record that a file is gone' using errcode = 'CD020';
    end if;
  end if;
  return new;
end
$$;
create trigger message_media_state_guard before update on public.message_media
  for each row execute function private.message_media_state_guard();

-- A row is deleted only after its file is gone. The exception is a cascade (deleting a whole shop runs this trigger one level deeper).
create function private.message_media_delete_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.file_state <> 'deleted' and pg_trigger_depth() < 2 then
    raise exception 'a media row is deleted only after its file is gone' using errcode = '23514';
  end if;
  return old;
end
$$;
create trigger message_media_delete_guard before delete on public.message_media
  for each row execute function private.message_media_delete_guard();

-- Delete is for the worker alone (the API never deletes a media row).
grant delete on public.message_media to app_worker;

-- ---------------------------------------------------------------- 4. the shops that have files to delete
-- A deliberate cross-shop read, worker only, shop ids only, in pages (same idea as private.list_shop_ids of migration 9).
create function private.list_shops_with_pending_media(p_after uuid, p_limit integer) returns table (shop_id uuid)
language sql stable security definer
set search_path = ''
as $$
  select distinct m.shop_id
  from public.message_media m
  where m.file_state = 'pending_delete' and (p_after is null or m.shop_id > p_after)
  order by m.shop_id
  limit least(greatest(coalesce(p_limit, 1), 1), 500)
$$;
revoke all on function private.list_shops_with_pending_media(uuid, integer) from public;
grant execute on function private.list_shops_with_pending_media(uuid, integer) to app_worker;

-- Rollback and recovery (documented, not scripted): drop the function and the two triggers above, restore the two checks of
-- migration 17 (only after no row is `deleted`), restore messages_guard from migration 17, revoke the two grants, empty and drop the bucket.
