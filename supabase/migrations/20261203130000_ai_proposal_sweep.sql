-- Phase 33C-3b-2: the SWEEP of action proposals (migration 37). Forward-only. Written without a database: NOT run yet.
-- What it adds, and why (docs/05 section 7.2d):
--   1. `ai_action_proposals.state_changed_at`: when the state last changed. Set by a trigger, never by code. A proposal that stays `executing`
--      (the worker died between the two transactions of 33C-3b-1) needs a clock to say "lost", and the table had none.
--   2. A partial index for the sweep (only the three states a sweep looks at).
--   3. `private.shops_with_stale_proposals(limit, lost_minutes)`: shop ids only, so the scheduled job can then work shop by shop (same pattern
--      as `private.shops_with_due_reservations`). Stale = `proposed` or `approved` past its expiry, or `executing` for longer than the limit.
-- The state machine of migration 36 already allows everything the sweep does (proposed or approved to expired by the backend after the time;
-- executing to failed by the backend). Nothing in the transition table, the grants or the policies changes.

alter table public.ai_action_proposals add column state_changed_at timestamptz not null default now();

create function private.ai_action_proposals_state_time() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status is distinct from old.status then
    new.state_changed_at := now();
  end if;
  return new;
end
$$;
create trigger ai_action_proposals_state_time before update on public.ai_action_proposals
  for each row execute function private.ai_action_proposals_state_time();

create index ai_action_proposals_sweep on public.ai_action_proposals (status, expires_at)
  where status in ('proposed', 'approved', 'executing');

create function private.shops_with_stale_proposals(p_limit integer default 200, p_lost_minutes integer default 15) returns table (shop_id uuid)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if p_lost_minutes is null or p_lost_minutes < 5 then
    raise exception 'an executing proposal is not called lost before 5 minutes' using errcode = '22023';
  end if;
  return query
    select distinct p.shop_id
    from public.ai_action_proposals p
    where (p.status in ('proposed', 'approved') and p.expires_at <= now())
       or (p.status = 'executing' and p.state_changed_at <= now() - make_interval(mins => p_lost_minutes))
    limit least(greatest(coalesce(p_limit, 1), 1), 500);
end
$$;

revoke all on function private.shops_with_stale_proposals(integer, integer) from public;
grant execute on function private.shops_with_stale_proposals(integer, integer) to app_worker;
