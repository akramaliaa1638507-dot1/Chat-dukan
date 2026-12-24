-- Phase 124 (old name 39A, part 4a; migration 52): a PERSON decides on a refund recommendation of the merchant AI. Forward-only. Written without a database: NOT run yet.
-- Migration 51 made recommendations readable only. This one adds the two human moves and nothing else:
--   open -> dismissed   (the person says no; an optional reason code)
--   open -> converted   (the person made a refund REQUEST from it; `converted_to_id` is that refund)
-- Rules held here, by a trigger, whatever the backend does:
--   * only a PERSON decides, as themselves, an active member with `refunds.approve` (the AI, the worker and the system never decide);
--   * only the decision columns change: everything the AI wrote and the database computed (amounts, reason, rationale, evidence) is frozen;
--   * a converted recommendation points at a refund of the SAME shop and the SAME payment that a merchant opened (not the AI, not the system);
--   * a dismissed or converted recommendation is final; the version goes up by one with every move; the time of the decision is set by the database.
-- This migration makes no refund, changes no payment and writes no message: the refund request is made by the refund service of phase 112, in its own transaction.
-- SQLSTATE: CD138 a frozen column was changed, CD139 the move is not allowed, CD140 not decided by a person with refunds.approve, CD141 the refund does not fit the recommendation.

alter table public.ai_recommendations
  add column decided_by uuid references public.profiles (user_id) on delete set null,
  add column decided_at timestamptz,
  add column status_reason text check (status_reason is null or (char_length(status_reason) <= 64 and status_reason ~ '^[a-z][a-z0-9_]*$'));
-- A decision has its time; an open recommendation has none. (The person may be gone later: `decided_by` can become null.)
alter table public.ai_recommendations
  add constraint ai_recommendations_decided_pair check ((status in ('dismissed', 'converted')) = (decided_at is not null));

create function private.ai_recommendations_update_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_perms text[];
begin
  if new.id <> old.id or new.shop_id <> old.shop_id or new.agent_id <> old.agent_id or new.run_id <> old.run_id or new.kind <> old.kind
     or new.order_id is distinct from old.order_id or new.payment_id is distinct from old.payment_id or new.currency <> old.currency
     or new.max_refundable_minor <> old.max_refundable_minor or new.suggested_amount_minor <> old.suggested_amount_minor
     or new.reason_code <> old.reason_code or new.evidence <> old.evidence or new.confidence <> old.confidence or new.rationale <> old.rationale
     or new.created_at <> old.created_at then
    raise exception 'only the decision on a recommendation changes' using errcode = 'CD138';
  end if;
  if not (old.status = 'open' and new.status in ('dismissed', 'converted')) then
    raise exception 'recommendation state % to % is not allowed', old.status, new.status using errcode = 'CD139';
  end if;
  -- A decision is a PERSON, as themselves, an active member with refunds.approve. The AI, the worker and the system never decide.
  if private.current_actor_type() <> 'user' or new.decided_by is null or private.current_user_id() is distinct from new.decided_by then
    raise exception 'a recommendation is decided by a person, as themselves' using errcode = 'CD140';
  end if;
  v_perms := private.member_permissions(old.shop_id, new.decided_by);
  if v_perms is null or not ('refunds.approve' = any (v_perms)) then
    raise exception 'only an active member with refunds.approve may decide a recommendation' using errcode = 'CD140';
  end if;
  if new.status = 'converted' then
    if old.kind <> 'refund' or new.converted_to_id is null or new.status_reason is not null then
      raise exception 'a converted recommendation names its refund and has no reason code' using errcode = 'CD141';
    end if;
    if not exists (
      select 1 from public.refunds r
      where r.shop_id = old.shop_id and r.id = new.converted_to_id and r.payment_id = old.payment_id and r.requested_by_type = 'merchant'
    ) then
      raise exception 'the refund is not a merchant request for the payment of the recommendation' using errcode = 'CD141';
    end if;
  elsif new.converted_to_id is not null then
    raise exception 'a dismissed recommendation has no refund' using errcode = 'CD141';
  end if;
  new.decided_at := now();
  new.updated_at := now();
  new.version := old.version + 1;
  return new;
end
$$;
create trigger ai_recommendations_update_guard before update on public.ai_recommendations
  for each row execute function private.ai_recommendations_update_guard();

-- Rights: the API may now change exactly the decision columns, and only for a person who holds refunds.approve in the shop of the transaction.
-- (Reading is unchanged: refunds.approve or payments.read. The worker still cannot write the table.)
grant update (status, status_reason, decided_by, converted_to_id) on public.ai_recommendations to app_api;
create policy ai_recommendations_api_decide on public.ai_recommendations for update to app_api
  using (shop_id = private.current_shop_id() and coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[]) && array['refunds.approve'])
  with check (shop_id = private.current_shop_id() and coalesce(private.member_permissions(shop_id, private.current_user_id()), '{}'::text[]) && array['refunds.approve']);
