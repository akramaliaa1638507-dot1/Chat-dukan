-- Phase 170 fix 11 (migration 66). Forward-only.
-- Bug: private.ai_apply_price_change (migration 58) runs with the actor `ai`, but product_variants only accepted a person,
-- so an APPROVED price change was always refused (CD020). This guard keeps the person-only rule and adds one narrow case:
-- an UPDATE of the price only, by actor `ai`, from inside a security definer function (never directly by a backend role).

create function private.product_variants_actor_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if private.current_actor_type() = 'user' then
    return new;
  end if;
  if tg_op = 'UPDATE' and private.current_actor_type() = 'ai' and current_user not in ('app_api', 'app_worker')
     and (to_jsonb(new) - 'price_minor' - 'updated_at') = (to_jsonb(old) - 'price_minor' - 'updated_at') then
    return new;
  end if;
  raise exception 'only a human-authenticated request may change %', tg_table_name using errcode = 'CD020';
end
$$;
revoke all on function private.product_variants_actor_guard() from public;

drop trigger product_variants_human_only on public.product_variants;
create trigger product_variants_human_only before insert or update on public.product_variants
  for each row execute function private.product_variants_actor_guard();
