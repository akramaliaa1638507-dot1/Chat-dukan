import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 130: text checks over the refund request tool, its registration and migration 53. They fail when the model gets a say in the amount, the payment or the reason, the tool opens a
// transaction or a refund move of its own, the API registers it, a shop can grant it before phase 131, or the database loses the one-open-AI-request-per-payment index.
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const read = (p: string): string => readFileSync(new URL(p, import.meta.url), "utf8");
const tool = strip(read("./refund-requests.ts"));
const worker = strip(read("../../../worker.ts"));
const server = strip(read("../../../server.ts"));
const catalog = strip(read("../../../../../shared/src/ai-setup/api.ts"));
const sql = read("../../../../../supabase/migrations/20261216120000_refund_one_open_ai_request.sql")
  .replace(/^--.*$/gm, "")
  .trim();
const count = (s: string, re: RegExp): number => (s.match(re) ?? []).length;

describe("the refund request tool", () => {
  it("is one bounded write tool at the shop scope that needs refunds.approve and names its limit", () => {
    expect(count(tool, /key: "[a-z_.]+"/g)).toBe(1);
    expect(tool).toContain(
      'key: "refund.request_create", scope: "shop", riskClass: "bounded_write"',
    );
    expect(tool).toContain('requiredPermission: "refunds.approve"');
    expect(tool).toContain('REFUND_REQUEST_LIMITS = ["max_amount_minor"]');
  });
  it("the model supplies only a recommendation id; the amount, the reason and the payment come from the stored recommendation", () => {
    expect(tool).toContain(
      "const requestIn = z.object({ recommendation_id: z.string().uuid() }).strict();",
    );
    expect(tool).toContain("amountMinor: rec.suggestedAmountMinor, reasonCode: rec.reasonCode");
    expect(tool).not.toMatch(/\bi\.(amount|payment|reason|status)/);
  });
  it("the limit is checked before anything is read or written", () => {
    const limit = tool.indexOf('ctx.limits["max_amount_minor"]');
    const read = tool.indexOf("recommendations.get(");
    const over = tool.indexOf("rec.suggestedAmountMinor > max");
    const open = tool.indexOf("refunds.openIn(");
    expect(limit).toBeGreaterThan(-1);
    expect(read).toBeGreaterThan(limit);
    expect(over).toBeGreaterThan(read);
    expect(open).toBeGreaterThan(over);
  });
  it("it writes through the one transaction of its call, in the AI's name, with the one key of the payment, and moves no refund further", () => {
    expect(tool).toContain(
      'refunds.openIn(ctx.q, { kind: "ai", agentId: ctx.agentId, runId: ctx.runId }',
    );
    expect(tool).toContain("idempotencyKey: `refund_req:${rec.paymentId}`");
    expect(tool).not.toMatch(/refunds\.(approve|complete|fail|reject|open)\(/);
    expect(tool).not.toMatch(/\.query\(|outbox|notify|messages/i);
    // the only mention of a transaction runner is the stub that refuses to open one
    expect(count(tool, /inShopTx|inJobTx|inAgentTx|inUserTx/g)).toBe(4);
    expect(count(tool, /never opens its own transaction/g)).toBe(4);
  });
});

describe("registration and reach", () => {
  it("the worker registers it and the API never does", () => {
    expect(worker).toContain("registerRefundRequestTools(toolRegistry);");
    expect(server).not.toMatch(
      /registerRefundRequestTools|createRefundRequestTools|refund-requests/,
    );
  });
  it("a shop can grant it only as a bounded write with a limit (owner decision D12: level 2)", () => {
    expect(catalog).toContain(
      '{ key: "refund.request_create", risk_class: "bounded_write", required_permission: "refunds.approve" }',
    );
    expect(catalog).toContain('"refund.request_create": ["max_amount_minor"]');
  });
});

describe("migration 53", () => {
  it("is exactly one partial unique index on AI requests that are still open", () => {
    expect(sql).toBe(
      "create unique index refunds_one_open_ai_request_per_payment on public.refunds (shop_id, payment_id)\n  where status = 'requested' and requested_by_type = 'ai';",
    );
  });
  it("the SQL check is in the runner", () => {
    expect(read("../../../../../supabase/tests/run-all.sh")).toContain(
      " refund_ai_request_unique.sql ",
    );
  });
});
