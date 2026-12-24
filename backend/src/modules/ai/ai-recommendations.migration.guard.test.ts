import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 123 (old name 39A part 3): text checks over migration 51, the refund recommendations of the merchant AI. They fail when the table can be written by hand, when the AI can
// choose an amount, when a function is open to a role that is not the worker, or when the table is not registered for isolation and privacy. The SQL itself is tested in
// supabase/tests/ai_recommendations.sql (not run yet).
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const sql = read("../../../../supabase/migrations/20261214120000_ai_recommendations.sql");
const body = sql.replace(/^--.*$/gm, "");

describe("migration 51: AI recommendations", () => {
  it("no application role can insert or update the table; the worker may delete only inside a privacy request; a person may only read", () => {
    expect(body).toContain("grant select on public.ai_recommendations to app_api;");
    expect(body).toContain("grant select, delete on public.ai_recommendations to app_worker;");
    expect(body).not.toMatch(/grant [a-z, ]*(insert|update)[a-z, ]* on public\.ai_recommendations/);
    expect(body).not.toMatch(
      /create policy [a-z_]+ on public\.ai_recommendations for (insert|update|all)/,
    );
    const worker = [
      ...body.matchAll(
        /create policy (\w+) on public\.ai_recommendations for (\w+) to app_worker\s+using \(([^;]*)\);/g,
      ),
    ];
    expect(worker.map((m) => m[2]).sort()).toEqual(["delete", "select"]);
    for (const m of worker)
      expect(m[3], m[1]).toContain("current_setting('app.privacy_request', true) = 'on'");
    expect(body).toMatch(
      /create policy ai_recommendations_api_read on public\.ai_recommendations for select to app_api[\s\S]*'refunds\.approve', 'payments\.read'/,
    );
  });
  it("the two functions are definer functions with an empty search path, granted to the worker only, and ask the AI guard first", () => {
    const fns = [
      ...body.matchAll(
        /create function private\.(ai_[a-z_]+)\(([^)]*)\)\s*returns[\s\S]*?\$\$([\s\S]*?)\$\$;/g,
      ),
    ];
    expect(fns.map((m) => m[1]).sort()).toEqual(["ai_recommend_refund", "ai_refund_candidates"]);
    for (const f of fns) expect(f[3], f[1]).toMatch(/private\.ai_report_shop\(/);
    expect((body.match(/security definer/g) ?? []).length).toBe(2);
    expect((body.match(/set search_path = ''/g) ?? []).length).toBe(2);
    expect(
      (body.match(/revoke all on function private\.ai_[a-z_]+\([a-z, ]*\) from public;/g) ?? [])
        .length,
    ).toBe(2);
    const grants = [
      ...body.matchAll(
        /grant execute on function private\.(ai_[a-z_]+)\([a-z, ]*\) to ([a-z_, ]+);/g,
      ),
    ];
    expect(grants).toHaveLength(2);
    for (const g of grants) expect(g[2]).toBe("app_worker");
  });
  it("the amounts are computed in the database from the payment and its refunds; the caller passes no amount, no order and no shop", () => {
    const sig = body.match(/create function private\.ai_recommend_refund\(([^)]*)\)/)?.[1] ?? "";
    expect(sig).toBe(
      "p_payment_id uuid, p_reason_code text, p_confidence text, p_rationale text, p_agent_id uuid, p_run_id uuid",
    );
    expect(body).toMatch(/v_max := v_pay\.amount_minor - v_pay\.refunded_minor/);
    expect(body).toMatch(
      /values \(v_shop, p_agent_id, p_run_id, 'refund', v_pay\.order_id, v_pay\.id, v_pay\.currency, v_max, v_max,/,
    );
    expect(body).not.toMatch(/p_amount|p_order|p_shop|p_suggested/);
  });
  it("the table cannot hold a wrong shape: a refund needs an order and a payment, one open per payment, a suggestion never above the maximum, a short text, ids only as evidence", () => {
    expect(body).toContain(
      "constraint ai_recommendations_refund_has_payment check (kind <> 'refund' or (order_id is not null and payment_id is not null))",
    );
    expect(body).toContain(
      "create unique index ai_recommendations_one_open_refund on public.ai_recommendations (shop_id, payment_id) where kind = 'refund' and status = 'open';",
    );
    expect(body).toContain("suggested_amount_minor <= max_refundable_minor");
    expect(body).toContain("char_length(rationale) between 1 and 500");
    expect(body).toContain(
      "foreign key (shop_id, order_id) references public.orders (shop_id, id)",
    );
    expect(body).toContain(
      "foreign key (shop_id, payment_id) references public.payments (shop_id, id)",
    );
  });
  it("makes no refund, no payment change, no order change and no message", () => {
    expect(body).not.toMatch(
      /\b(insert into|update|delete from)\s+public\.(refunds|payments|orders|returns|deliveries|messages|outbox)/i,
    );
    expect(body).not.toMatch(/outbox|notify|pg_notify/i);
  });
  it("the table is registered for isolation and for privacy with a handler, and the SQL check is in the runner", () => {
    expect(read("../../isolation/registry.ts")).toContain(
      '{ name: "public.ai_recommendations", kind: "tenant", clientRead: false }',
    );
    const map = read("../privacy/data-map.ts");
    expect(map).toContain(
      '{ table: "public.ai_recommendations", subject: "customer", personal: ["rationale"], handlerId: "ai_recommendations", erase: "handler"',
    );
    expect(map).not.toContain('phase: "39A"');
    expect(read("../privacy/index.ts")).toContain(
      "privacyHandlers.register(aiRecommendationsHandler);",
    );
    expect(read("../../../../supabase/tests/run-all.sh")).toContain(" ai_recommendations.sql ");
  });
});
