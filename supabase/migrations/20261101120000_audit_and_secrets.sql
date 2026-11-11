-- Phase 6, migration 5: audit log (append-only), integration accounts, encrypted integration credentials.
-- Forward-only. Written without a database: NOT run against a real database yet.
--
-- What is here (docs/01 sections 5, 12 and 19, docs/03 sections 5 and 18):
--   1. public.audit_logs          append-only record of sensitive actions, one scope per row
--   2. public.integration_accounts a shop's connection to a provider (no secrets in it)
--   3. private.integration_credentials  the secrets, envelope encrypted by the API (AES-256-GCM)
--   4. private.list_stale_credentials   ids only, for master key rotation by the worker
-- The database never sees a plaintext secret and never holds a master key. Encryption happens in the
-- backend (backend/src/secrets). The master keys live in the deployment environment, not here.

-- ---------------------------------------------------------------- 1. audit_logs

create table public.audit_logs (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  -- 'shop' rows belong to one shop. 'platform' rows (our team, Company AI) are written by the admin
  -- phases later; no backend role may insert them yet (the insert policy below allows 'shop' only).
  scope_type text not null default 'shop' check (scope_type in ('shop', 'platform')),
  -- Deliberately NO foreign keys on shop_id and actor_id: audit history must outlive a deleted shop or user.
  shop_id uuid,
  actor_type text not null check (actor_type in ('user', 'ai', 'system', 'admin')),
  actor_id uuid,
  -- AI actions (docs/05 section 12). No foreign key yet: ai_agent_runs is created in phase 33A.
  agent_run_id uuid,
  approved_by uuid,
  action text not null check (char_length(action) <= 80 and action ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,3}$'),
  entity_type text not null check (entity_type ~ '^[a-z][a-z0-9_]{1,40}$'),
  entity_id text check (entity_id is null or char_length(entity_id) <= 100),
  -- Already redacted by the backend (backend/src/audit/redact.ts). Never put secrets here.
  before jsonb,
  after jsonb,
  request_id text check (request_id is null or char_length(request_id) <= 100),
  ip text check (ip is null or char_length(ip) <= 64),
  user_agent text check (user_agent is null or char_length(user_agent) <= 200),
  constraint audit_scope_matches_shop check ((scope_type = 'shop') = (shop_id is not null)),
  constraint audit_user_has_actor check (actor_type <> 'user' or actor_id is not null),
  constraint audit_ai_has_agent_and_run check (actor_type <> 'ai' or (actor_id is not null and agent_run_id is not null)),
  constraint audit_system_has_no_actor check (actor_type <> 'system' or actor_id is null),
  constraint audit_size_cap check (coalesce(pg_column_size(before), 0) + coalesce(pg_column_size(after), 0) <= 16384)
);
create index audit_logs_shop_idx on public.audit_logs (shop_id, id desc);
create index audit_logs_created_idx on public.audit_logs (created_at);

-- Append-only, enforced twice: no UPDATE or DELETE grant for any backend role (below), and triggers that
-- refuse the change even for the table owner. Retention (24 months minimum) is handled later by dropping
-- whole partitions or by a reviewed maintenance script, never by an application role.
create or replace function private.audit_logs_immutable() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_logs is append-only' using errcode = 'CD010';
end
$$;

create trigger audit_logs_no_change before update or delete on public.audit_logs
  for each row execute function private.audit_logs_immutable();
create trigger audit_logs_no_truncate before truncate on public.audit_logs
  for each statement execute function private.audit_logs_immutable();

alter table public.audit_logs enable row level security;

revoke all on public.audit_logs from public, anon, authenticated, app_api, app_worker;
grant select, insert on public.audit_logs to app_api;
grant insert on public.audit_logs to app_worker;

-- Read: only this shop's rows, only through the API (which checks audit.read first).
create policy audit_logs_api_read on public.audit_logs for select to app_api
  using (scope_type = 'shop' and shop_id = private.current_shop_id());

-- Write: only for the shop of the current transaction. A user row can only name the user of the
-- transaction (nobody can write an audit row in another person's name). The 'admin' actor type is not
-- allowed for the backend roles yet.
create policy audit_logs_backend_insert on public.audit_logs for insert to app_api, app_worker
  with check (
    scope_type = 'shop'
    and shop_id = private.current_shop_id()
    and actor_type in ('user', 'system', 'ai')
    and (actor_type <> 'user' or actor_id = private.current_user_id())
  );

-- ---------------------------------------------------------------- 2. integration_accounts

create table public.integration_accounts (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops (id) on delete cascade,
  provider_type text not null check (provider_type in ('channel', 'commerce', 'gateway', 'courier', 'sheet', 'email')),
  -- A registry of provider keys (reference table, docs/01 section 5) comes with the first adapter.
  provider_key text not null check (provider_key ~ '^[a-z][a-z0-9_]{1,31}$'),
  status text not null default 'pending' check (status in ('pending', 'connected', 'error', 'disabled', 'revoked')),
  external_account_id text check (external_account_id is null or char_length(external_account_id) between 1 and 200),
  capabilities jsonb not null default '{}'::jsonb,
  last_sync_at timestamptz,
  last_error text check (last_error is null or char_length(last_error) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint integration_accounts_shop_id_key unique (shop_id, id),
  constraint integration_accounts_external_key unique (shop_id, provider_key, external_account_id)
);
create index integration_accounts_shop_type_idx on public.integration_accounts (shop_id, provider_type);

create trigger integration_accounts_updated_at before update on public.integration_accounts
  for each row execute function private.set_updated_at();

alter table public.integration_accounts enable row level security;

-- No DELETE for backend roles: a connection is revoked (status), not erased. Deleting a shop cascades.
revoke all on public.integration_accounts from public, anon, authenticated, app_api, app_worker;
grant select, insert, update on public.integration_accounts to app_api;
grant select, update on public.integration_accounts to app_worker;

create policy integration_accounts_api_all on public.integration_accounts for all to app_api
  using (shop_id = private.current_shop_id())
  with check (shop_id = private.current_shop_id());
create policy integration_accounts_worker_read on public.integration_accounts for select to app_worker
  using (shop_id = private.current_shop_id());
create policy integration_accounts_worker_update on public.integration_accounts for update to app_worker
  using (shop_id = private.current_shop_id())
  with check (shop_id = private.current_shop_id());

-- ---------------------------------------------------------------- 3. integration_credentials

-- Envelope encryption (docs/03 section 5): a random data key encrypts the secret, a master key wraps the
-- data key. Both use AES-256-GCM. The row is bound to its shop and account through the encryption
-- context, so a stolen row cannot be pasted onto another account.
-- Deviation from docs/01 section 5: two extra columns (wrapped_key, wrap_nonce) hold the wrapped data key.
create table private.integration_credentials (
  integration_account_id uuid primary key,
  shop_id uuid not null,
  ciphertext bytea,
  nonce bytea,
  wrapped_key bytea,
  wrap_nonce bytea,
  -- Which master key wrapped the data key. key_id and key_version stay after revoke (history only).
  key_id text not null check (key_id ~ '^[a-z0-9][a-z0-9_-]{0,31}$'),
  key_version integer not null check (key_version >= 1),
  format_version smallint not null default 1,
  rotated_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint integration_credentials_account_fk foreign key (shop_id, integration_account_id)
    references public.integration_accounts (shop_id, id) on delete cascade,
  -- A live row has all four binary fields. A revoked row has none: the secret is gone, not just flagged.
  constraint integration_credentials_live_or_revoked check (
    (revoked_at is null and ciphertext is not null and nonce is not null and wrapped_key is not null and wrap_nonce is not null)
    or (revoked_at is not null and ciphertext is null and nonce is null and wrapped_key is null and wrap_nonce is null)
  ),
  constraint integration_credentials_sizes check (
    (nonce is null or octet_length(nonce) = 12)
    and (wrap_nonce is null or octet_length(wrap_nonce) = 12)
    and (wrapped_key is null or octet_length(wrapped_key) = 48)
    and (ciphertext is null or octet_length(ciphertext) between 17 and 16400)
  )
);
create index integration_credentials_shop_idx on private.integration_credentials (shop_id);
create index integration_credentials_key_idx on private.integration_credentials (key_id, key_version) where revoked_at is null;

create trigger integration_credentials_updated_at before update on private.integration_credentials
  for each row execute function private.set_updated_at();

alter table private.integration_credentials enable row level security;

-- Clients (anon, authenticated) get nothing. No DELETE for anyone: revoking wipes the secret instead.
revoke all on private.integration_credentials from public, anon, authenticated, app_api, app_worker;
grant select, insert, update on private.integration_credentials to app_api, app_worker;

create policy integration_credentials_backend_all on private.integration_credentials for all to app_api, app_worker
  using (shop_id = private.current_shop_id())
  with check (shop_id = private.current_shop_id());

-- ---------------------------------------------------------------- 4. rotation helper

-- Master key rotation (docs/03 section 5 item 3) must visit every shop, but the worker runs under a
-- one-shop row policy. This narrow function is the only cross-shop read: it returns ids only (never a
-- secret, never a wrapped key) of live credentials not yet wrapped by the given key version. The worker
-- then handles each one inside that shop's own transaction.
create or replace function private.list_stale_credentials(p_key_id text, p_key_version integer, p_limit integer)
returns table (shop_id uuid, integration_account_id uuid)
language sql stable security definer
set search_path = ''
as $$
  select c.shop_id, c.integration_account_id
  from private.integration_credentials c
  where c.revoked_at is null
    and (c.key_id <> p_key_id or c.key_version <> p_key_version)
  order by c.created_at, c.integration_account_id
  limit least(greatest(coalesce(p_limit, 1), 1), 500)
$$;

revoke all on function private.list_stale_credentials(text, integer, integer) from public;
grant execute on function private.list_stale_credentials(text, integer, integer) to app_worker;
-- app_api gets nothing: the API never rotates keys.
