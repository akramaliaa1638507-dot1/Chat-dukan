import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 90 (old name 33D part 2): text checks over migration 40 (the platform_ops views). They fail when a view starts to carry content, a
// person, free text or a payload, when a table is read that was not reviewed, or when the platform AI role is given more than SELECT on the views.
const sql = readFileSync(
  new URL("../../../../supabase/migrations/20261204130000_platform_ops_views.sql", import.meta.url),
  "utf8",
);
const code = sql.replace(/^\s*--.*$/gm, "");
const views = [
  ...code.matchAll(
    /create view platform_ops\.([a-z_]+) with \(security_barrier = true\) as([\s\S]*?);\n/g,
  ),
].map((m) => ({ name: m[1] as string, body: m[2] as string }));

describe("migration 40: platform_ops views", () => {
  it("creates exactly the eight reviewed views, each a security barrier", () => {
    expect(views.map((v) => v.name).sort()).toEqual([
      "agent_runs_daily",
      "ai_budgets_state",
      "ai_cost_by_shop_daily",
      "ai_kill_switches_state",
      "ai_usage_daily",
      "cost_entries_current",
      "job_queue_state",
      "webhook_event_state",
    ]);
    expect((code.match(/create view /g) ?? []).length).toBe(8);
    expect((code.match(/security_barrier = true/g) ?? []).length).toBe(8);
  });
  it("reads only the reviewed tables", () => {
    const from = new Set(
      views.flatMap((v) => [...v.body.matchAll(/\bfrom ([a-z_]+\.[a-z_]+)/g)].map((m) => m[1])),
    );
    expect([...from].sort()).toEqual([
      "private.outbox_events",
      "private.webhook_events",
      "public.ai_agent_runs",
      "public.ai_budgets",
      "public.ai_kill_switches",
      "public.ai_runs",
      "public.platform_cost_entries",
    ]);
  });
  it("never selects content, a person, free text, a payload or a secret", () => {
    for (const v of views) {
      expect(v.body, v.name).not.toMatch(
        /\.(payload|message|content|body|body_sha256|reason|note|last_error|entered_by|set_by|external_account_id|customer_id|dedupe_key|signature_verified|conversation_id|correlation_id|error_reason|thread_key|prompt|summary|idempotency_key|trigger_ref)\b/,
      );
      expect(v.body, v.name).not.toMatch(
        /\b(customers|messages|orders|payments|products|conversations)\b/,
      );
    }
  });
  it("a shop id appears only where cost, usage and failure figures need it", () => {
    const withShop = views
      .filter((v) => /\bshop_id\b/.test(v.body))
      .map((v) => v.name)
      .sort();
    // ai_usage_daily counts distinct shops, which is a count and not an identifier
    expect(withShop).toEqual([
      "ai_budgets_state",
      "ai_cost_by_shop_daily",
      "ai_kill_switches_state",
      "ai_usage_daily",
    ]);
    expect(views.find((v) => v.name === "ai_usage_daily")!.body).toContain(
      "count(distinct r.shop_id)",
    );
    expect(views.find((v) => v.name === "ai_usage_daily")!.body).not.toMatch(
      /r\.shop_id,|, r\.shop_id/,
    );
  });
  it("the platform AI role gets SELECT on exactly these views, and nothing is granted to anybody else", () => {
    expect((code.match(/\bgrant /g) ?? []).length).toBe(1);
    const grant = code.slice(code.indexOf("grant select on"));
    expect(grant).toContain("to app_platform_ai;");
    for (const v of views) expect(grant, v.name).toContain(`platform_ops.${v.name}`);
    expect(code).toContain(
      "from public, anon, authenticated, app_api, app_worker, app_platform_ai;",
    );
    expect(code).not.toMatch(/grant (insert|update|delete|all|usage|execute)/i);
  });
  it("changes nothing else: no table, function, policy, role or trigger", () => {
    expect(code).not.toMatch(
      /create (table|function|policy|role|trigger|index|schema)|alter table|drop /i,
    );
  });
});
