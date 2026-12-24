import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 138 (old name 39B part 9): text checks over migration 56, the assistant correcting a stock count inside a limit. They fail when the function can touch anything but the on-hand stock of one variant and
// its ledger row, when the model can name a shop, a reason or the limit, when it is open to a role that is not the worker, or when the limit or the reserved check is dropped. The SQL itself is tested in
// supabase/tests/ai_count_correct.sql (not run yet).
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const sql = read("../../../../supabase/migrations/20261219120000_ai_count_correct.sql");
const body = sql.replace(/^--.*$/gm, "");

describe("migration 56: the assistant corrects a stock count", () => {
  it("one definer function with an empty search path, granted to the worker only, asking the AI guard first; no table, no policy, no grant on a table", () => {
    const fn = body.match(
      /create function private\.ai_count_correct\(([^)]*)\)\s*returns[\s\S]*?\$\$([\s\S]*?)\$\$;/,
    );
    expect(fn?.[1]).toBe(
      "p_variant_id uuid, p_counted numeric, p_note text, p_max_units integer, p_agent_id uuid, p_run_id uuid",
    );
    expect(fn?.[2]).toMatch(/private\.ai_report_shop\(1\)/);
    expect((body.match(/create function/g) ?? []).length).toBe(1);
    expect((body.match(/security definer/g) ?? []).length).toBe(1);
    expect((body.match(/set search_path = ''/g) ?? []).length).toBe(1);
    expect(body).toContain(
      "revoke all on function private.ai_count_correct(uuid, numeric, text, integer, uuid, uuid) from public;",
    );
    expect(body).toContain(
      "grant execute on function private.ai_count_correct(uuid, numeric, text, integer, uuid, uuid) to app_worker;",
    );
    expect((body.match(/grant execute on function/g) ?? []).length).toBe(1);
    expect(body).not.toMatch(/create table|create policy|alter table|\bgrant\b[^;]*\bon public\./);
    expect(body).not.toMatch(/p_shop|p_reason|p_source|p_reserved|p_price/);
  });
  it("it changes only on_hand of one level and writes one ledger row of reason adjustment and source ai", () => {
    const updates = [...body.matchAll(/update public\.(\w+) set ([^;]*?) where/g)];
    expect(updates.map((u) => `${u[1]}:${u[2]}`)).toEqual(["inventory_levels:on_hand = v_target"]);
    const inserts = [...body.matchAll(/insert into public\.(\w+)/g)].map((m) => m[1]);
    expect(inserts.sort()).toEqual(["inventory_levels", "inventory_movements"]);
    expect(body).toContain("'adjustment', v_delta, 0, v_target, v_level.reserved, 'ai'");
    expect(body).not.toMatch(/\b(delete from|truncate)\b/i);
    expect(body).not.toMatch(
      /stock_reservations|public\.orders|price_minor|product_variants set|products set|outbox|notify|pg_notify/i,
    );
  });
  it("keeps the rules of the person's own adjustment: the lock, the limit, the reserved floor, archived and tracked variants, and the repeat key", () => {
    expect(body).toMatch(
      /from public\.inventory_levels l where l\.shop_id = v_shop and l\.variant_id = p_variant_id for update;/,
    );
    expect(body).toContain("if abs(v_delta) > p_max_units then");
    expect(body).toContain("errcode = 'CD140'");
    expect(body).toContain("if v_target < v_level.reserved then");
    expect(body).toContain("errcode = 'CD141'");
    expect(body).toContain("v_var.variant_status <> 'active' or v_var.product_status = 'archived'");
    expect(body).toContain("v_var.tracking <> 'none'");
    expect(body).toContain("'ai_count:' || p_run_id::text || ':' || p_variant_id::text");
    expect(body).toContain("if p_max_units is null or p_max_units < 1 then");
  });
  it("the tool is registered by the worker, is grantable with its units limit since phase 139, and its SQL check is in the runner", () => {
    expect(read("../../worker.ts")).toContain("registerInventoryCorrectionTools(toolRegistry);");
    const contract = read("../../../../shared/src/ai-setup/api.ts");
    expect(contract).toContain(
      '{ key: "inventory.count_correct", risk_class: "bounded_write", required_permission: "inventory.adjust" }',
    );
    expect(contract).toContain('"inventory.count_correct": ["max_units_per_correction"]');
    expect(read("../../../../supabase/tests/run-all.sh")).toContain(" ai_count_correct.sql ");
  });
});
