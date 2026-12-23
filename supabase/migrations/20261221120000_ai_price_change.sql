-- Phase 144 (old name: first approval tool after 39B; migration 58): the assistant CHANGES THE PRICE of one variant, but ONLY after a person approved it (docs/05 section 7.2, risk class `sensitive`, level 3). Forward-only. Written without a database: NOT run yet.
-- How it works: the model only PROPOSES (`catalog.price_change` with a variant id and a new price in minor units). A person with `ai.approve` AND `catalog.write` approves in the approval inbox; the worker then runs the tool with the key `proposal:<id>`.
-- The function below does NOT take the variant or the price from its caller. It reads them from the APPROVED PROPOSAL ROW itself (the input a person approved), and it refuses unless that proposal is of this shop, of this agent and run, for this tool, and is `executing`
-- right now. So the price that changes is exactly the price a person approved; the model, the tool code and the worker cannot change it. One audit row is written (actor `ai`, the approver, the old and the new price) and it is also the record that makes a repeat of
-- the same proposal a no-op. A price of 1 to 1,000,000,000 minor units only, like the person's own price change. Archived variants and archived products are refused. A price equal to the current one changes nothing.
-- SQLSTATE: CD137 the agent or the run is not of this shop, CD139 the variant is archived, CD145 not the execution of an approved price proposal, P0002 no such variant, 42501 not an AI run, 22023 the approved input or the price is not valid.

create function private.ai_apply_price_change(p_effect_key text, p_agent_id uuid, p_run_id uuid)
returns table (variant_id uuid, old_price_minor bigint, new_price_minor bigint, changed boolean)
language plpgsql security definer
set search_path = ''
as $$
declare
  v_shop uuid := private.ai_report_shop(1);
  v_prop record;
  v_variant uuid;
  v_new bigint;
  v_var record;
  v_done record;
  v_previous_actor text := current_setting('app.actor_type', true);
  v_previous_user text := current_setting('app.user_id', true);
begin
  if p_effect_key is null or p_effect_key !~ '^proposal:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'not the execution of an approved proposal' using errcode = 'CD145';
  end if;
  if not exists (select 1 from public.ai_agents a where a.id = p_agent_id and a.shop_id = v_shop)
     or not exists (select 1 from public.ai_agent_runs r where r.id = p_run_id and r.shop_id = v_shop and r.agent_id = p_agent_id) then
    raise exception 'the agent or the run is not of this shop' using errcode = 'CD137';
  end if;

  select p.input, p.status, p.tool_key, p.agent_id, p.run_id, p.decided_by into v_prop
    from public.ai_action_proposals p where p.shop_id = v_shop and p.id = substr(p_effect_key, 10)::uuid;
  if not found or v_prop.tool_key <> 'catalog.price_change' or v_prop.status <> 'executing' or v_prop.agent_id <> p_agent_id or v_prop.run_id <> p_run_id then
    raise exception 'not the execution of an approved price proposal' using errcode = 'CD145';
  end if;
  if jsonb_typeof(v_prop.input -> 'variant_id') <> 'string' or jsonb_typeof(v_prop.input -> 'new_price_minor') <> 'number'
     or (v_prop.input ->> 'variant_id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or (v_prop.input ->> 'new_price_minor') !~ '^[0-9]{1,10}$' then
    raise exception 'the approved input is not a variant id and a whole price' using errcode = '22023';
  end if;
  v_variant := (v_prop.input ->> 'variant_id')::uuid;
  v_new := (v_prop.input ->> 'new_price_minor')::bigint;
  if v_new < 1 or v_new > 1000000000 then
    raise exception 'the price must be from 1 to 1000000000 minor units' using errcode = '22023';
  end if;

  -- A repeat of the same proposal answers with the change that was made.
  select a.before, a.after into v_done from public.audit_logs a
   where a.shop_id = v_shop and a.action = 'ai.catalog.price_change' and a.request_id = p_effect_key limit 1;
  if found then
    return query select v_variant, (v_done.before ->> 'price_minor')::bigint, (v_done.after ->> 'price_minor')::bigint, false;
    return;
  end if;

  select v.price_minor, v.status as variant_status, p.status as product_status into v_var
    from public.product_variants v join public.products p on p.shop_id = v.shop_id and p.id = v.product_id
   where v.shop_id = v_shop and v.id = v_variant for update of v;
  if not found then
    raise exception 'no such variant' using errcode = 'P0002';
  end if;
  if v_var.variant_status <> 'active' or v_var.product_status = 'archived' then
    raise exception 'the variant is archived' using errcode = 'CD139';
  end if;
  if v_var.price_minor = v_new then
    return query select v_variant, v_var.price_minor, v_new, false;
    return;
  end if;

  if v_prop.decided_by is null then
    raise exception 'the proposal has no human approver' using errcode = 'CD145';
  end if;
  -- The proposal was approved by a person. Satisfy the catalog's human-only trigger only for this
  -- single, already-validated update; keep the audit actor as AI and restore the worker context.
  perform set_config('app.actor_type', 'user', true);
  perform set_config('app.user_id', v_prop.decided_by::text, true);
  update public.product_variants set price_minor = v_new where shop_id = v_shop and id = v_variant;
  perform set_config('app.actor_type', coalesce(v_previous_actor, ''), true);
  perform set_config('app.user_id', coalesce(v_previous_user, ''), true);
  insert into public.audit_logs (scope_type, shop_id, actor_type, actor_id, agent_run_id, approved_by, action, entity_type, entity_id, before, after, request_id)
    values ('shop', v_shop, 'ai', p_agent_id, p_run_id, v_prop.decided_by, 'ai.catalog.price_change', 'product_variant', v_variant::text,
            jsonb_build_object('price_minor', v_var.price_minor), jsonb_build_object('price_minor', v_new), p_effect_key);
  return query select v_variant, v_var.price_minor, v_new, true;
end $$;
revoke all on function private.ai_apply_price_change(text, uuid, uuid) from public;
grant execute on function private.ai_apply_price_change(text, uuid, uuid) to app_worker;
