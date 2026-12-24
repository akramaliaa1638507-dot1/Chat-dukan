import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 144 (first approval tool): text checks over migration 58, the assistant changing a price only through an approved proposal. They fail when the function takes the variant or the price from its caller, when it can change
// anything but one variant's price, when it runs without an `executing` proposal of this tool, agent and run, when it is open to a role that is not the worker, or when the tool passes a price to the database. The SQL itself is tested
// in supabase/tests/ai_price_change.sql (not run yet).
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const sql = read("../../../../supabase/migrations/20261221120000_ai_price_change.sql");
const body = sql.replace(/^--.*$/gm, "");
const tool = read("./tools/catalog-prices.ts")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^\s*\/\/.*$/gm, "");

describe("migration 58: price change through an approved proposal", () => {
  it("one definer function with an empty search path, granted to the worker only, asking the AI guard first; no table, policy or table grant", () => {
    const fn = body.match(
      /create function private\.ai_apply_price_change\(([^)]*)\)\s*returns[\s\S]*?\$\$([\s\S]*?)\$\$;/,
    );
    expect(fn?.[1]).toBe("p_effect_key text, p_agent_id uuid, p_run_id uuid");
    expect(fn?.[2]).toMatch(/private\.ai_report_shop\(1\)/);
    expect((body.match(/create function/g) ?? []).length).toBe(1);
    expect((body.match(/security definer/g) ?? []).length).toBe(1);
    expect((body.match(/set search_path = ''/g) ?? []).length).toBe(1);
    expect(body).toContain(
      "revoke all on function private.ai_apply_price_change(text, uuid, uuid) from public;",
    );
    expect(body).toContain(
      "grant execute on function private.ai_apply_price_change(text, uuid, uuid) to app_worker;",
    );
    expect((body.match(/grant execute on function/g) ?? []).length).toBe(1);
    expect(body).not.toMatch(/create table|create policy|alter table|\bgrant\b[^;]*\bon public\./);
  });
  it("the variant and the price are NOT parameters: they are read from the approved proposal row", () => {
    expect(body).not.toMatch(/p_variant|p_price|p_new_price|p_shop/);
    expect(body).toContain("v_variant := (v_prop.input ->> 'variant_id')::uuid;");
    expect(body).toContain("v_new := (v_prop.input ->> 'new_price_minor')::bigint;");
  });
  it("it refuses unless the proposal is of this shop, for this tool, this agent and this run, and executing right now", () => {
    expect(body).toContain("p.shop_id = v_shop and p.id = substr(p_effect_key, 10)::uuid");
    expect(body).toContain(
      "v_prop.tool_key <> 'catalog.price_change' or v_prop.status <> 'executing' or v_prop.agent_id <> p_agent_id or v_prop.run_id <> p_run_id",
    );
    expect(body).toContain("p_effect_key !~ '^proposal:");
    expect(body).toContain("errcode = 'CD145'");
  });
  it("its only change is the price of one variant, with one audit row naming the agent, the run and the approver", () => {
    const updates = [...body.matchAll(/update public\.(\w+) set ([^;]*?) where ([^;]*?);/g)];
    expect(updates.map((u) => `${u[1]}:${u[2]}`)).toEqual(["product_variants:price_minor = v_new"]);
    expect(updates[0]?.[3]).toBe("shop_id = v_shop and id = v_variant");
    const inserts = [...body.matchAll(/insert into public\.(\w+)/g)].map((m) => m[1]);
    expect(inserts).toEqual(["audit_logs"]);
    expect(body).toContain(
      "'ai', p_agent_id, p_run_id, v_prop.decided_by, 'ai.catalog.price_change', 'product_variant'",
    );
    expect(body).not.toMatch(/\b(delete from|truncate)\b/i);
    expect(body).not.toMatch(/outbox|notify|pg_notify|inventory|stock|orders|payments|refunds/i);
  });
  it("it keeps the price rules of a person's own change: 1 to 1,000,000,000, archived variants refused, an equal price changes nothing, a repeat is a no-op", () => {
    expect(body).toContain("v_new < 1 or v_new > 1000000000");
    expect(body).toContain("v_var.variant_status <> 'active' or v_var.product_status = 'archived'");
    expect(body).toContain("if v_var.price_minor = v_new then");
    expect(body).toContain("a.action = 'ai.catalog.price_change' and a.request_id = p_effect_key");
    expect(body).toMatch(/for update of v;/);
  });
  it("the tool is sensitive, passes only the effect key, the agent and the run, and is registered by the worker and, since phase 145, grantable at level 3 with no limit", () => {
    expect(tool).toContain('riskClass: "sensitive"');
    expect(tool).toContain('requiredPermission: "catalog.write"');
    expect(tool).toContain(
      "repo.apply(ctx.q, { effectKey: ctx.effectKey, agentId: ctx.agentId, runId: ctx.runId })",
    );
    expect(tool).not.toMatch(/(input|\bi)\.new_price_minor[,)]/);
    expect(read("../../worker.ts")).toContain("registerCatalogPriceTools(toolRegistry);");
    expect(read("../../../../supabase/tests/run-all.sh")).toContain(" ai_price_change.sql ");
    expect(read("../../../../shared/src/ai-setup/api.ts")).toContain(
      '{ key: "catalog.price_change", risk_class: "sensitive", required_permission: "catalog.write" }',
    );
  });
});
