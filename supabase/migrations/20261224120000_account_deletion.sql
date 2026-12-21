-- Phase 159 (migration 61): ACCOUNT DELETION, database side (docs/13-account-deletion.md). Forward-only. Written without a database: NOT run yet.
-- Why a migration first: today a signed-in person cannot be deleted at all. Eight foreign keys to `public.profiles (user_id)` (orders.approved_by, payments.confirmed_by, refunds and returns requested_by and decided_by,
-- deliveries.assignee_user_id and requested_by) have no "on delete" action, and the guard triggers of those tables forbid changing those columns, so even "on delete set null" would be refused.
-- DECISION (Claude, owner delegated the legal choices on 2026-12-20; a lawyer must confirm before launch): the profile row is kept and ERASED IN PLACE (name and language removed, account disabled, `erased_at` set), and only the
-- sign-in (auth.users) is deleted. The records of orders, payments, refunds, returns and deliveries keep pointing at an empty profile, so they stay valid for the 7 years the privacy map already says, and name nobody.
-- Therefore the link from `public.profiles` to `auth.users` (with "on delete cascade") is dropped here.
-- This migration adds: the erased marker with a guard, a closed table for requests (with the shop choices kept inside it), and the person's own functions: look, list the shops they solely own, request deletion (14 day wait), cancel.
-- NOT here (phase 160): the erase itself after the wait, the worker job, the routes, the call that deletes the sign-in at Supabase, signing the person out everywhere, and the check that the person used their second factor.
-- SQLSTATE: CD150 only the system may set `erased_at`; CD151 no signed-in person; CD152 not allowed (platform staff account, disabled or erased profile); CD153 a request is already pending;
-- CD154 the choices do not cover exactly the shops the person solely owns, or are malformed; CD155 a transfer target is not an active member of that shop; CD156 nothing to cancel.

-- 1. The profile is erased in place ------------------------------------------------------------------------------------------------------------------------
alter table public.profiles drop constraint profiles_user_id_fkey;
alter table public.profiles add column erased_at timestamptz;
alter table public.profiles add constraint profiles_erased_is_empty
  check (erased_at is null or (display_name is null and locale is null and status = 'disabled'));

create function private.profiles_erased_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if private.current_actor_type() <> 'system' then
    raise exception 'only the system may mark a profile as erased' using errcode = 'CD150';
  end if;
  return new;
end
$$;
create trigger profiles_erased_guard before update of erased_at on public.profiles
  for each row when (new.erased_at is distinct from old.erased_at) execute function private.profiles_erased_guard();

-- 2. Requests, with the choice made for each shop the person solely owns -------------------------------------------------------------------------------------
create table private.account_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (user_id),
  status text not null default 'pending' check (status in ('pending', 'cancelled', 'done')),
  requested_at timestamptz not null default now(),
  -- 14 days after the request (the waiting time of the decision in docs/13).
  due_at timestamptz not null,
  cancelled_at timestamptz,
  completed_at timestamptz,
  -- What was chosen for each shop the person solely owned: [{shop_id, choice: transfer or close, new_owner_user_id, previous_shop_status}]. Kept inside the request on purpose:
  -- a request then has no shop column and is not tenant data. A cancel reads previous_shop_status to open a closed shop again.
  choices jsonb not null default '[]',
  constraint account_deletion_requests_times check (
    due_at > requested_at
    and ((status = 'cancelled') = (cancelled_at is not null))
    and ((status = 'done') = (completed_at is not null))
  )
);
-- One open request per person.
create unique index account_deletion_one_pending on private.account_deletion_requests (user_id) where status = 'pending';
create index account_deletion_due_idx on private.account_deletion_requests (due_at) where status = 'pending';

alter table private.account_deletion_requests enable row level security;
revoke all on private.account_deletion_requests from public, anon, authenticated, app_api, app_worker, app_platform_ai;

-- 3. The person's own functions (run as the signed-in person; granted to app_api only) ----------------------------------------------------------------------

-- The caller's open request, if any (0 or 1 row).
create function private.account_deletion_current()
returns table (id uuid, status text, requested_at timestamptz, due_at timestamptz)
language plpgsql security definer stable
set search_path = ''
as $$
declare
  v_user uuid := nullif(current_setting('app.user_id', true), '')::uuid;
begin
  if v_user is null then
    raise exception 'sign-in required' using errcode = 'CD151';
  end if;
  return query select r.id, r.status, r.requested_at, r.due_at
    from private.account_deletion_requests r where r.user_id = v_user and r.status = 'pending';
end
$$;

-- The shops the caller solely owns (not closed ones), with every other active member who could take over.
create function private.account_deletion_sole_owner_shops()
returns table (shop_id uuid, shop_name text, candidate_user_id uuid, candidate_name text)
language plpgsql security definer stable
set search_path = ''
as $$
declare
  v_user uuid := nullif(current_setting('app.user_id', true), '')::uuid;
begin
  if v_user is null then
    raise exception 'sign-in required' using errcode = 'CD151';
  end if;
  return query
    select s.id, s.name, c.user_id, p.display_name
    from public.shops s
    join public.memberships me on me.shop_id = s.id and me.user_id = v_user and me.status = 'active'
    join public.roles mr on mr.id = me.role_id and mr.key = 'owner' and mr.shop_id is null
    left join public.memberships c on c.shop_id = s.id and c.user_id <> v_user and c.status = 'active'
    left join public.profiles p on p.user_id = c.user_id and p.status = 'active' and p.erased_at is null
    where s.status <> 'closed'
      and not exists (
        select 1 from public.memberships o join public.roles r on r.id = o.role_id and r.key = 'owner' and r.shop_id is null
        where o.shop_id = s.id and o.user_id <> v_user and o.status = 'active'
      )
      and (c.user_id is null or p.user_id is not null)
    order by s.name, p.display_name nulls last;
end
$$;

-- p_choices: a JSON array with one item per solely-owned shop: {"shop_id": "...", "choice": "close"} or {"shop_id": "...", "choice": "transfer", "new_owner_user_id": "..."}.
-- A transfer makes the chosen active member an owner at once; a close shuts the shop at once. Both stay when the request is cancelled, except that a cancel opens a shop that this request closed.
create function private.request_account_deletion(p_choices jsonb)
returns table (id uuid, due_at timestamptz)
language plpgsql security definer
set search_path = ''
as $$
declare
  v_user uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  v_request uuid;
  v_due timestamptz := now() + interval '14 days';
  v_owner_role uuid;
  v_needed uuid[];
  v_given uuid[];
  v_item jsonb;
  v_shop uuid;
  v_choice text;
  v_target uuid;
  v_prev text;
  v_saved jsonb := '[]'::jsonb;
begin
  if v_user is null then
    raise exception 'sign-in required' using errcode = 'CD151';
  end if;
  if exists (select 1 from private.admin_users a where a.user_id = v_user)
     or not exists (select 1 from public.profiles p where p.user_id = v_user and p.status = 'active' and p.erased_at is null) then
    raise exception 'this account cannot be deleted here' using errcode = 'CD152';
  end if;
  if exists (select 1 from private.account_deletion_requests r where r.user_id = v_user and r.status = 'pending') then
    raise exception 'a deletion request is already pending' using errcode = 'CD153';
  end if;
  if p_choices is null or jsonb_typeof(p_choices) <> 'array' then
    raise exception 'choices must be a JSON array' using errcode = 'CD154';
  end if;

  select coalesce(array_agg(distinct x.shop_id), '{}') into v_needed from private.account_deletion_sole_owner_shops() x;
  begin
    select coalesce(array_agg((e ->> 'shop_id')::uuid), '{}') into v_given from jsonb_array_elements(p_choices) e;
  exception when others then
    raise exception 'choices are malformed' using errcode = 'CD154';
  end;
  if cardinality(v_given) <> (select count(distinct g) from unnest(v_given) g)
     or not (v_needed @> v_given and v_given @> v_needed) then
    raise exception 'give exactly one choice for each shop you solely own' using errcode = 'CD154';
  end if;

  select r.id into v_owner_role from public.roles r where r.key = 'owner' and r.shop_id is null;
  insert into private.account_deletion_requests (user_id, due_at) values (v_user, v_due) returning private.account_deletion_requests.id into v_request;

  for v_item in select e from jsonb_array_elements(p_choices) e loop
    v_shop := (v_item ->> 'shop_id')::uuid;
    v_choice := v_item ->> 'choice';
    if v_choice = 'transfer' then
      begin
        v_target := (v_item ->> 'new_owner_user_id')::uuid;
      exception when others then
        raise exception 'choices are malformed' using errcode = 'CD154';
      end;
      if v_target is null or v_target = v_user
         or not exists (
           select 1 from public.memberships m join public.profiles p on p.user_id = m.user_id
           where m.shop_id = v_shop and m.user_id = v_target and m.status = 'active' and p.status = 'active' and p.erased_at is null) then
        raise exception 'the new owner must be another active member of the shop' using errcode = 'CD155';
      end if;
      update public.memberships set role_id = v_owner_role where shop_id = v_shop and user_id = v_target;
      v_saved := v_saved || jsonb_build_object('shop_id', v_shop, 'choice', 'transfer', 'new_owner_user_id', v_target);
    elsif v_choice = 'close' then
      select s.status into v_prev from public.shops s where s.id = v_shop;
      update public.shops s set status = 'closed' where s.id = v_shop;
      v_saved := v_saved || jsonb_build_object('shop_id', v_shop, 'choice', 'close', 'previous_shop_status', v_prev);
    else
      raise exception 'choice must be transfer or close' using errcode = 'CD154';
    end if;
  end loop;
  update private.account_deletion_requests r set choices = v_saved where r.id = v_request;

  return query select v_request, v_due;
end
$$;

create function private.cancel_account_deletion()
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_user uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  v_request uuid;
begin
  if v_user is null then
    raise exception 'sign-in required' using errcode = 'CD151';
  end if;
  select r.id into v_request from private.account_deletion_requests r where r.user_id = v_user and r.status = 'pending' for update;
  if v_request is null then
    raise exception 'there is no pending deletion request' using errcode = 'CD156';
  end if;
  -- A shop that this request closed is opened again (only if it is still closed).
  update public.shops s set status = x.prev
    from (
      select (e ->> 'shop_id')::uuid as shop_id, e ->> 'previous_shop_status' as prev
      from private.account_deletion_requests r, jsonb_array_elements(r.choices) e
      where r.id = v_request and e ->> 'choice' = 'close'
    ) x
    where s.id = x.shop_id and s.status = 'closed';
  update private.account_deletion_requests set status = 'cancelled', cancelled_at = now() where id = v_request;
  return true;
end
$$;

revoke all on function private.account_deletion_current() from public;
revoke all on function private.account_deletion_sole_owner_shops() from public;
revoke all on function private.request_account_deletion(jsonb) from public;
revoke all on function private.cancel_account_deletion() from public;
grant execute on function private.account_deletion_current() to app_api;
grant execute on function private.account_deletion_sole_owner_shops() to app_api;
grant execute on function private.request_account_deletion(jsonb) to app_api;
grant execute on function private.cancel_account_deletion() to app_api;
