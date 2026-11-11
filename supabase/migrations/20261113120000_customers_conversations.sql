-- Phase 19A, migration 17: customers, addresses, channel identities, conversations, messages, media metadata
-- (docs/01 sections 6 and 31, docs/02 section 37).
-- Forward-only. Written without a database: NOT applied, NOT run (owner testing policy).
--
-- What is here:
--   1. customers              the shop's customer. Personal fields can be blanked (anonymized_at), the row stays for history.
--   2. customer_addresses     delivery addresses (at most 10 per customer).
--   3. channel_identities     who a customer is on a channel (WhatsApp number, widget visitor id). Unique per shop, channel and external id.
--   4. conversations          ONE thread per channel identity; inbox sorting and unread count are kept by a trigger on messages.
--   5. message_media          file METADATA only. No bucket exists yet (brief item 154): the file itself arrives with a later phase.
--   6. messages               in and out. A repeated inbound message (same external id) can never be stored twice.
--   7. private.link_webhook_event_customer   lets the code that processes an event set customer_id on it (closes the gap of brief item 142).
--   8. foreign keys that earlier phases left open: consent_records, data_requests, webhook_events now point at customers.
--
-- Rules this migration enforces in the database itself (the service code relies on them, it does not replace them):
--   a. Every row carries shop_id and every link between tables is a composite (shop_id, id) key, so a message can never sit in a
--      conversation of another shop and a conversation can never point at another shop's customer.
--   b. A message is written once. Only its delivery columns can change afterwards, and only forward (queued, sent, delivered, read).
--   c. The inbox order (last_message_at), the unread count and the re-opening of a closed conversation happen in the SAME statement as
--      the message insert (trigger), so no code path can forget them.
--   d. An anonymized customer cannot be changed again and cannot get personal data back.
--   e. A phone number belongs to one customer per shop (partial unique index).

-- Memberships get a (shop_id, id) key so that an assignment can point at a member of the SAME shop only.
alter table public.memberships add constraint memberships_shop_id_id_key unique (shop_id, id);

-- ================================================================ 1. customers

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  display_name text check (display_name is null or char_length(btrim(display_name)) between 1 and 120),
  phone_e164 text check (phone_e164 is null or phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  email text check (email is null or (char_length(email) <= 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+$')),
  language_code text references public.languages (code),
  -- channel: created by the first message of a new person. merchant: typed in by a member.
  source text not null default 'channel' check (source in ('channel', 'merchant')),
  anonymized_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customers_shop_id_id_key unique (shop_id, id),
  constraint customers_anonymized_blank check (anonymized_at is null or (display_name is null and phone_e164 is null and email is null))
);
create unique index customers_phone_key on public.customers (shop_id, phone_e164) where phone_e164 is not null;
create index customers_list on public.customers (shop_id, created_at desc, id);
create trigger customers_updated_at before update on public.customers
  for each row execute function private.set_updated_at();

create function private.customers_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.anonymized_at is not null and new is distinct from old then
    raise exception 'an anonymized customer cannot be changed' using errcode = '23514';
  end if;
  if new.shop_id <> old.shop_id then
    raise exception 'a customer cannot move to another shop' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger customers_guard before update on public.customers
  for each row execute function private.customers_guard();

-- ================================================================ 2. customer_addresses

create table public.customer_addresses (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  customer_id uuid not null,
  label text check (label is null or char_length(btrim(label)) between 1 and 40),
  country_code char(2) not null references public.countries (code),
  city text not null check (char_length(btrim(city)) between 1 and 100),
  line1 text not null check (char_length(btrim(line1)) between 1 and 200),
  line2 text check (line2 is null or char_length(line2) <= 200),
  postal_code text check (postal_code is null or char_length(postal_code) <= 20),
  is_default boolean not null default false,
  validated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customer_addresses_shop_id_id_key unique (shop_id, id),
  constraint customer_addresses_customer_fk foreign key (shop_id, customer_id)
    references public.customers (shop_id, id) on delete cascade
);
create unique index customer_addresses_one_default on public.customer_addresses (shop_id, customer_id) where is_default;
create index customer_addresses_by_customer on public.customer_addresses (shop_id, customer_id, created_at);
create trigger customer_addresses_updated_at before update on public.customer_addresses
  for each row execute function private.set_updated_at();

create function private.limit_customer_addresses() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select count(*) from public.customer_addresses a where a.shop_id = new.shop_id and a.customer_id = new.customer_id) >= 10 then
    raise exception 'a customer can have at most 10 addresses' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger customer_addresses_limit before insert on public.customer_addresses
  for each row execute function private.limit_customer_addresses();

-- ================================================================ 3. channel_identities

create table public.channel_identities (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  customer_id uuid not null,
  -- Open on purpose (brief section 4: a new channel is data, not a schema change). The adapter of the channel owns the key.
  channel_key text not null check (channel_key ~ '^[a-z][a-z0-9_]{1,31}$'),
  -- The channel's own id for this person, normalized by the adapter (WhatsApp: the number without the plus; widget: visitor id).
  external_id text not null check (char_length(external_id) between 1 and 200),
  -- The name the person shows on the channel (profile name). Free text from outside: shown as plain text only.
  handle text check (handle is null or char_length(handle) <= 120),
  created_at timestamptz not null default now(),
  constraint channel_identities_key unique (shop_id, channel_key, external_id),
  constraint channel_identities_shop_id_id_key unique (shop_id, id),
  constraint channel_identities_customer_fk foreign key (shop_id, customer_id)
    references public.customers (shop_id, id) on delete cascade
);
create index channel_identities_by_customer on public.channel_identities (shop_id, customer_id);

-- ================================================================ 4. conversations

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  customer_id uuid not null,
  channel_identity_id uuid not null,
  channel_key text not null check (channel_key ~ '^[a-z][a-z0-9_]{1,31}$'),
  -- The connected account the customer wrote to (which shop number). Null for the website widget.
  integration_account_id uuid,
  status text not null default 'open' check (status in ('open', 'pending_merchant', 'closed')),
  ai_mode text not null default 'on' check (ai_mode in ('on', 'paused', 'human')),
  assigned_membership_id uuid,
  language_code text references public.languages (code),
  unread_count integer not null default 0 check (unread_count >= 0 and unread_count <= 100000),
  -- Inbox sorting. Updated by the trigger on messages, never by code.
  last_message_at timestamptz,
  -- Start of the 24 hour reply window of WhatsApp (phase 22 reads it).
  last_inbound_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint conversations_shop_id_id_key unique (shop_id, id),
  -- ONE thread per channel identity: a second inbound message goes to the same thread.
  constraint conversations_one_per_identity unique (shop_id, channel_identity_id),
  constraint conversations_customer_fk foreign key (shop_id, customer_id)
    references public.customers (shop_id, id) on delete cascade,
  constraint conversations_identity_fk foreign key (shop_id, channel_identity_id)
    references public.channel_identities (shop_id, id) on delete cascade,
  constraint conversations_account_fk foreign key (shop_id, integration_account_id)
    references public.integration_accounts (shop_id, id),
  -- A member who leaves the shop only empties the assignment (needs PostgreSQL 15 or newer, brief item 156).
  constraint conversations_assignee_fk foreign key (shop_id, assigned_membership_id)
    references public.memberships (shop_id, id) on delete set null (assigned_membership_id),
  constraint conversations_closed_matches_status check ((status = 'closed') = (closed_at is not null))
);
create index conversations_inbox on public.conversations (shop_id, status, last_message_at desc nulls last, id);
create index conversations_by_customer on public.conversations (shop_id, customer_id);
create index conversations_assigned on public.conversations (shop_id, assigned_membership_id) where assigned_membership_id is not null;
create trigger conversations_updated_at before update on public.conversations
  for each row execute function private.set_updated_at();

-- ================================================================ 5. message_media (metadata only)

create table public.message_media (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  kind text not null check (kind in ('image', 'audio', 'video', 'document', 'sticker')),
  mime text not null check (char_length(mime) <= 100 and mime ~ '^[a-z0-9][a-z0-9.+-]*/[a-z0-9][a-z0-9.+-]*$'),
  size_bytes bigint not null check (size_bytes >= 0 and size_bytes <= 104857600),
  sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  -- Inside the bucket of a later phase. The first part is always the shop id (the storage policy of that phase relies on it).
  storage_path text not null check (char_length(storage_path) <= 300 and storage_path like shop_id::text || '/%'),
  -- Speech to text or text read from an image (phases 31 and 32). Personal data: blanked first when media is erased.
  transcript text check (transcript is null or char_length(transcript) <= 8000),
  -- A database transaction cannot delete a file. Erasure and expiry therefore only MARK the row; the storage job of a later phase
  -- deletes the file and then the row. Until then the file exists (brief item 154).
  file_state text not null default 'stored' check (file_state in ('stored', 'pending_delete')),
  delete_requested_at timestamptz,
  created_at timestamptz not null default now(),
  constraint message_media_shop_id_id_key unique (shop_id, id),
  constraint message_media_state_time check ((file_state = 'pending_delete') = (delete_requested_at is not null))
);
create index message_media_expiry on public.message_media (shop_id, created_at) where file_state = 'stored';
create index message_media_to_delete on public.message_media (shop_id, delete_requested_at) where file_state = 'pending_delete';

-- ================================================================ 6. messages

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null,
  conversation_id uuid not null,
  direction text not null check (direction in ('in', 'out')),
  sender_type text not null check (sender_type in ('customer', 'ai', 'merchant', 'system')),
  -- The member who typed an outgoing merchant message. Emptied when the member is removed.
  sender_membership_id uuid,
  -- The channel's own message id. With the conversation it makes a repeated inbound message harmless.
  external_message_id text check (external_message_id is null or char_length(external_message_id) between 1 and 200),
  -- Chosen by the screen once per press of Send: a double tap or a retry after a lost answer stores ONE message.
  client_key uuid,
  content_type text not null check (content_type in ('text', 'audio', 'image', 'video', 'document', 'template')),
  text text check (text is null or char_length(text) <= 4096),
  media_id uuid,
  language_code text references public.languages (code),
  -- received: an incoming message. queued, sent, delivered, read, failed: the life of an outgoing one.
  delivery_status text not null check (delivery_status in ('received', 'queued', 'sent', 'delivered', 'read', 'failed')),
  delivered_at timestamptz,
  read_at timestamptz,
  failed_reason text check (failed_reason is null or char_length(failed_reason) <= 100),
  -- An incoming message over the per customer limit: stored (a customer message is never thrown away) but it does not start the AI.
  throttled boolean not null default false,
  -- No foreign key: ai_runs does not exist yet (phase 24).
  ai_run_id uuid,
  created_at timestamptz not null default now(),
  constraint messages_shop_id_id_key unique (shop_id, id),
  constraint messages_conversation_fk foreign key (shop_id, conversation_id)
    references public.conversations (shop_id, id) on delete cascade,
  constraint messages_media_fk foreign key (shop_id, media_id)
    references public.message_media (shop_id, id),
  constraint messages_sender_fk foreign key (shop_id, sender_membership_id)
    references public.memberships (shop_id, id) on delete set null (sender_membership_id),
  constraint messages_direction_sender check (
    (direction = 'in' and sender_type = 'customer' and delivery_status = 'received')
    or (direction = 'out' and sender_type in ('ai', 'merchant', 'system') and delivery_status <> 'received')
  ),
  constraint messages_has_content check (text is not null or media_id is not null),
  constraint messages_throttle_inbound_only check (not throttled or direction = 'in'),
  constraint messages_merchant_member check (sender_type = 'merchant' or sender_membership_id is null)
);
create unique index messages_external_key on public.messages (shop_id, conversation_id, external_message_id) where external_message_id is not null;
create unique index messages_client_key on public.messages (shop_id, conversation_id, client_key) where client_key is not null;
create index messages_thread on public.messages (shop_id, conversation_id, created_at desc, id desc);
create index messages_expiry on public.messages (shop_id, created_at);

-- Delivery can only move forward. The rest of a message never changes.
create function private.messages_guard() returns trigger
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
create trigger messages_guard before update on public.messages
  for each row execute function private.messages_guard();

-- Inbox order, unread count and re-opening: same statement as the insert.
create function private.messages_after_insert() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.conversations c
     set last_message_at = greatest(coalesce(c.last_message_at, new.created_at), new.created_at),
         last_inbound_at = case when new.direction = 'in' then greatest(coalesce(c.last_inbound_at, new.created_at), new.created_at) else c.last_inbound_at end,
         unread_count = case when new.direction = 'in' then least(c.unread_count + 1, 100000) else c.unread_count end,
         status = case when new.direction = 'in' and c.status = 'closed' then 'open' else c.status end,
         closed_at = case when new.direction = 'in' and c.status = 'closed' then null else c.closed_at end
   where c.shop_id = new.shop_id and c.id = new.conversation_id;
  return new;
end
$$;
create trigger messages_after_insert after insert on public.messages
  for each row execute function private.messages_after_insert();

-- ================================================================ 7. link an inbox event to a customer

-- Webhook events keep the raw provider payload, which may hold personal data. A deletion request can only blank the payload of an event
-- that names the customer (brief item 142). The processing code calls this in the SAME transaction in which it finds or creates the customer.
-- Definer function because the worker may read webhook events but not change them. It acts only on the shop of the transaction.
create function private.link_webhook_event_customer(p_event_id uuid, p_customer_id uuid) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_shop uuid := private.current_shop_id();
  v_n integer;
begin
  if v_shop is null then
    return false;
  end if;
  update private.webhook_events e
     set customer_id = p_customer_id
   where e.id = p_event_id
     and e.shop_id = v_shop
     and (e.customer_id is null or e.customer_id = p_customer_id)
     and exists (select 1 from public.customers c where c.shop_id = v_shop and c.id = p_customer_id);
  get diagnostics v_n = row_count;
  return v_n = 1;
end
$$;
revoke all on function private.link_webhook_event_customer(uuid, uuid) from public;
grant execute on function private.link_webhook_event_customer(uuid, uuid) to app_worker;

-- ================================================================ 8. foreign keys left open by earlier phases

-- No customer could exist before this migration, so no row can break these (a member consent has no customer id and is ignored).
alter table public.consent_records add constraint consent_records_customer_fk foreign key (shop_id, customer_id)
  references public.customers (shop_id, id);
alter table public.data_requests add constraint data_requests_customer_fk foreign key (shop_id, customer_id)
  references public.customers (shop_id, id);
alter table private.webhook_events add constraint webhook_events_customer_fk foreign key (shop_id, customer_id)
  references public.customers (shop_id, id);

-- ================================================================ 9. RLS and grants (shop scoped, API and worker only)

alter table public.customers enable row level security;
alter table public.customer_addresses enable row level security;
alter table public.channel_identities enable row level security;
alter table public.conversations enable row level security;
alter table public.message_media enable row level security;
alter table public.messages enable row level security;
revoke all on public.customers, public.customer_addresses, public.channel_identities, public.conversations, public.message_media, public.messages
  from public, anon, authenticated, app_api, app_worker;

-- Customers are never deleted (anonymized instead). The columns a person or an inbound message may set are named.
grant select, insert on public.customers to app_api, app_worker;
grant update (display_name, phone_e164, email, language_code, anonymized_at) on public.customers to app_api, app_worker;
-- Addresses and identities: created, changed (addresses only) and deleted (a deletion request or the merchant).
grant select, insert, delete on public.customer_addresses, public.channel_identities to app_api, app_worker;
grant update (label, country_code, city, line1, line2, postal_code, is_default, validated_at) on public.customer_addresses to app_api, app_worker;
grant update (handle) on public.channel_identities to app_api, app_worker;
-- Conversations: the trigger on messages and the services change these columns. Delete is for erasure.
grant select, insert, delete on public.conversations to app_api, app_worker;
grant update (status, ai_mode, assigned_membership_id, language_code, integration_account_id, unread_count, last_message_at, last_inbound_at, closed_at)
  on public.conversations to app_api, app_worker;
-- Media rows: written once; only the transcript and the deletion mark change. The row is deleted by the storage job of a later phase.
grant select, insert on public.message_media to app_api, app_worker;
grant update (transcript, file_state, delete_requested_at) on public.message_media to app_api, app_worker;
-- Messages: written once; delivery columns change; delete is for erasure and expiry.
grant select, insert, delete on public.messages to app_api, app_worker;
grant update (delivery_status, delivered_at, read_at, failed_reason) on public.messages to app_api, app_worker;

create policy customers_backend_all on public.customers for all to app_api, app_worker
  using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());
create policy customer_addresses_backend_all on public.customer_addresses for all to app_api, app_worker
  using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());
create policy channel_identities_backend_all on public.channel_identities for all to app_api, app_worker
  using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());
create policy conversations_backend_all on public.conversations for all to app_api, app_worker
  using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());
create policy message_media_backend_all on public.message_media for all to app_api, app_worker
  using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());
create policy messages_backend_all on public.messages for all to app_api, app_worker
  using (shop_id = private.current_shop_id()) with check (shop_id = private.current_shop_id());

-- Rollback and recovery (documented, not scripted): drop the three foreign keys of part 8, the function of part 7 and the six tables
-- in the order messages, message_media, conversations, channel_identities, customer_addresses, customers. Safe only before the first
-- real customer: after that the tables hold the shop's customer history and consent proof points at them (take a backup first).
