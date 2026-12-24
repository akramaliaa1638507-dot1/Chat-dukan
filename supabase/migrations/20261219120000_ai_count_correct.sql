-- Phase 138 (old name 39B, part 9; migration 56): the assistant CORRECTS THE STOCK COUNT of one variant, inside a limit (docs/05 section 8.3, bounded write, level 2). Forward-only. Written without a database: NOT run yet.
-- The one function below sets `on_hand` of ONE variant to a counted quantity, but only when the change is within the limit the shop set on the grant (`max_units_per_correction`: the most units one correction may add or remove).
-- It reuses the rules of the person's own stock adjustment: the level row is locked, stock never goes below what is reserved, whole units only for units that do not allow fractions (the trigger of migration 13), and
-- the change writes ONE ledger row in the same transaction (`inventory_movements`, reason `adjustment`, source `ai`, the model's note, an idempotency key). It does not touch reservations, orders, prices, products or variants.
-- The same run correcting the same variant twice is one correction (the key `ai_count:{run}:{variant}`); a count that already equals the stock records nothing. A variant that is archived, or tracked by serial or batch, is refused
-- (a person does those). The ledger is the record of the change; no separate audit row is written (the person's flow writes one, the AI flows of phases 130 to 137 write none).
-- SQLSTATE: CD137 the agent or the run is not of this shop, CD139 the variant is archived, CD140 the change is bigger than the limit, CD141 the count is below what is reserved, CD142 the variant is tracked by serial or batch,
-- P0002 no such variant, 42501 not an AI run, 22023 the limit or the count is not valid, 23514 a fraction for a whole-unit variant or an empty note.

create function private.ai_count_correct(p_variant_id uuid, p_counted numeric, p_note text, p_max_units integer, p_agent_id uuid, p_run_id uuid)
returns table (movement_id bigint, delta numeric, on_hand_after numeric, created boolean)
language plpgsql security definer
set search_path = ''
as $$
declare
  v_shop uuid := private.ai_report_shop(1);
  v_key text := 'ai_count:' || p_run_id::text || ':' || p_variant_id::text;
  v_var record;
  v_level record;
  v_target numeric(14, 4);
  v_delta numeric(14, 4);
  v_move bigint;
begin
  if p_max_units is null or p_max_units < 1 then
    raise exception 'the limit must be a whole number from 1' using errcode = '22023';
  end if;
  if p_counted is null or p_counted < 0 or p_counted > 1000000000 then
    raise exception 'the counted quantity must be from 0 to 1000000000' using errcode = '22023';
  end if;
  if p_note is null or char_length(btrim(p_note)) < 1 or char_length(p_note) > 200 then
    raise exception 'the note must be 1 to 200 characters' using errcode = '23514';
  end if;
  if not exists (select 1 from public.ai_agents a where a.id = p_agent_id and a.shop_id = v_shop)
     or not exists (select 1 from public.ai_agent_runs r where r.id = p_run_id and r.shop_id = v_shop and r.agent_id = p_agent_id) then
    raise exception 'the agent or the run is not of this shop' using errcode = 'CD137';
  end if;

  -- A repeat of the same run for the same variant answers with the correction that exists.
  select m.id, m.delta_on_hand, m.on_hand_after into v_var from public.inventory_movements m where m.shop_id = v_shop and m.idempotency_key = v_key;
  if found then
    return query select v_var.id, v_var.delta_on_hand, v_var.on_hand_after, false;
    return;
  end if;

  select v.status as variant_status, p.status as product_status, v.tracking into v_var
    from public.product_variants v join public.products p on p.shop_id = v.shop_id and p.id = v.product_id
   where v.shop_id = v_shop and v.id = p_variant_id;
  if not found then
    raise exception 'no such variant' using errcode = 'P0002';
  end if;
  if v_var.variant_status <> 'active' or v_var.product_status = 'archived' then
    raise exception 'the variant is archived' using errcode = 'CD139';
  end if;
  if v_var.tracking <> 'none' then
    raise exception 'a variant tracked by serial or batch is counted by a person' using errcode = 'CD142';
  end if;

  insert into public.inventory_levels (shop_id, variant_id) values (v_shop, p_variant_id) on conflict (shop_id, variant_id) do nothing;
  select l.on_hand, l.reserved into v_level from public.inventory_levels l where l.shop_id = v_shop and l.variant_id = p_variant_id for update;

  v_target := round(p_counted, 4);
  v_delta := v_target - v_level.on_hand;
  if v_delta = 0 then
    return query select null::bigint, 0::numeric, v_level.on_hand, false;
    return;
  end if;
  if abs(v_delta) > p_max_units then
    raise exception 'the change is bigger than the limit' using errcode = 'CD140';
  end if;
  if v_target < v_level.reserved then
    raise exception 'the count is below what is reserved' using errcode = 'CD141';
  end if;

  update public.inventory_levels set on_hand = v_target where shop_id = v_shop and variant_id = p_variant_id;
  insert into public.inventory_movements (shop_id, variant_id, reason, delta_on_hand, delta_reserved, on_hand_after, reserved_after, source, note, idempotency_key)
    values (v_shop, p_variant_id, 'adjustment', v_delta, 0, v_target, v_level.reserved, 'ai', btrim(p_note), v_key)
    returning id into v_move;
  return query select v_move, v_delta::numeric, v_target::numeric, true;
end $$;
revoke all on function private.ai_count_correct(uuid, numeric, text, integer, uuid, uuid) from public;
grant execute on function private.ai_count_correct(uuid, numeric, text, integer, uuid, uuid) to app_worker;
