-- Phase 161 (migration 62): ACCOUNT DELETION, THE ERASE AFTER THE WAIT (docs/13-account-deletion.md). Forward-only. Written without a database: NOT run yet.
-- Three functions for the worker only (actor `system`, role app_worker): list the requests that are due, erase one account, and mark one request done.
-- ERASE IN PLACE (phase 159): the profile row stays and is emptied; the sign-in is deleted by phase 162 (NOT here). So this migration does NOT delete `public.profiles` and does NOT touch `auth.users`.
-- What `erase_account` does, in ONE transaction, safe to repeat:
--   1. memberships of the person: a membership is removed, EXCEPT where the person is still the only active owner of a shop (the other owner left in the meantime): that shop is CLOSED now and the membership stays
--      (the guard `memberships_protect_last_owner` would refuse its removal; a closed shop with an empty profile as owner is harmless and the shop erasure takes it later);
--   2. the assistant threads of the person are deleted (their messages go with them: `on delete cascade`);
--   3. the idempotency keys of the person (`private.request_keys`) are deleted;
--   4. the profile is emptied (name and language removed, disabled, `erased_at` set; the table check `profiles_erased_is_empty` holds).
-- It does NOT touch: orders, payments, refunds, returns, deliveries and their histories (kept 7 years, they name nobody once the profile is empty), the team memory items and other rows that only carry the id of the person,
-- consent records (proof), `feature_flags`, `feature_flag_changes` and `platform_cost_entries` (staff only: platform staff cannot request deletion, D5 of docs/13).
-- `complete_account_deletion` is a separate step so that phase 162 can delete the sign-in at Supabase between the erase and the "done" mark; a failed sign-in delete leaves the request `pending` and the whole job is repeated.
-- SQLSTATE: CD157 only the system may run this; CD158 the request does not exist, is not waiting or is not due yet; CD159 the profile of the request is not erased yet; CD152 the person is platform staff now (refused, a person looks at it); 22023 bad limit.

-- 1. The requests that are due ---------------------------------------------------------------------------------------------------------------------------------
create function private.account_deletions_due(p_limit integer default 20)
returns table (request_id uuid, user_id uuid)
language plpgsql security definer stable
set search_path = ''
as $$
begin
  if private.current_actor_type() <> 'system' then
    raise exception 'only the system lists due account deletions' using errcode = 'CD157';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'limit must be 1 to 100' using errcode = '22023';
  end if;
  return query
    select r.id, r.user_id from private.account_deletion_requests r
    where r.status = 'pending' and r.due_at <= now()
    order by r.due_at, r.id limit p_limit;
end
$$;

-- 2. The erase ---------------------------------------------------------------------------------------------------------------------------------------------------
-- Returns the counts as JSON (numbers only). A repeat after a success changes nothing and returns the same kind of answer with zeros.
create function private.erase_account(p_request uuid)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_status text;
  v_due timestamptz;
  v_owner_role uuid;
  v_m record;
  v_removed integer := 0;
  v_kept integer := 0;
  v_closed integer := 0;
  v_threads integer := 0;
  v_keys integer := 0;
  v_rows integer;
begin
  if private.current_actor_type() <> 'system' then
    raise exception 'only the system erases an account' using errcode = 'CD157';
  end if;
  select r.user_id, r.status, r.due_at into v_user, v_status, v_due
    from private.account_deletion_requests r where r.id = p_request for update;
  if not found or v_status <> 'pending' or v_due > now() then
    raise exception 'the request is not waiting or not due yet' using errcode = 'CD158';
  end if;
  if exists (select 1 from private.admin_users a where a.user_id = v_user) then
    raise exception 'this person is platform staff now' using errcode = 'CD152';
  end if;
  select r.id into v_owner_role from public.roles r where r.key = 'owner' and r.shop_id is null;

  -- 1. Memberships.
  for v_m in select m.id, m.shop_id, (m.status = 'active' and m.role_id = v_owner_role) as is_owner from public.memberships m where m.user_id = v_user loop
    if v_m.is_owner and not exists (
      select 1 from public.memberships o where o.shop_id = v_m.shop_id and o.id <> v_m.id and o.status = 'active' and o.role_id = v_owner_role
    ) then
      update public.shops s set status = 'closed' where s.id = v_m.shop_id and s.status <> 'closed';
      get diagnostics v_rows = row_count;
      v_closed := v_closed + v_rows;
      v_kept := v_kept + 1;
    else
      delete from public.memberships where id = v_m.id;
      v_removed := v_removed + 1;
    end if;
  end loop;

  -- 2. Assistant threads (messages go with them).
  delete from public.ai_assistant_threads t where t.user_id = v_user;
  get diagnostics v_threads = row_count;

  -- 3. Idempotency keys.
  delete from private.request_keys k where k.user_id = v_user;
  get diagnostics v_keys = row_count;

  -- 4. The profile, in place. Only when it is not yet erased (a repeat does not move erased_at).
  update public.profiles p set display_name = null, locale = null, status = 'disabled', erased_at = now()
    where p.user_id = v_user and p.erased_at is null;

  return jsonb_build_object('memberships_removed', v_removed, 'memberships_kept', v_kept, 'shops_closed', v_closed, 'threads_deleted', v_threads, 'request_keys_deleted', v_keys);
end
$$;

-- 3. The "done" mark ---------------------------------------------------------------------------------------------------------------------------------------------
create function private.complete_account_deletion(p_request uuid)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_status text;
begin
  if private.current_actor_type() <> 'system' then
    raise exception 'only the system completes an account deletion' using errcode = 'CD157';
  end if;
  select r.user_id, r.status into v_user, v_status from private.account_deletion_requests r where r.id = p_request for update;
  if not found then
    raise exception 'there is no such request' using errcode = 'CD158';
  end if;
  if v_status = 'done' then
    return false;
  end if;
  if v_status <> 'pending' then
    raise exception 'the request is not waiting' using errcode = 'CD158';
  end if;
  if not exists (select 1 from public.profiles p where p.user_id = v_user and p.erased_at is not null) then
    raise exception 'the profile is not erased yet' using errcode = 'CD159';
  end if;
  update private.account_deletion_requests set status = 'done', completed_at = now() where id = p_request;
  return true;
end
$$;

revoke all on function private.account_deletions_due(integer) from public;
revoke all on function private.erase_account(uuid) from public;
revoke all on function private.complete_account_deletion(uuid) from public;
grant execute on function private.account_deletions_due(integer) to app_worker;
grant execute on function private.erase_account(uuid) to app_worker;
grant execute on function private.complete_account_deletion(uuid) to app_worker;
