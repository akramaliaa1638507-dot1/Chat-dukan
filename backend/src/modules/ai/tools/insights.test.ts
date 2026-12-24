import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Queryable } from "../../../db/pool.js";
import { ToolRegistry, validateToolDefinition } from "./registry.js";
import {
  createInsightTools,
  pgAiReportsRepo,
  registerInsightTools,
  summarizeCodCash,
  summarizeDeliveries,
  summarizePayments,
  summarizeRefunds,
  summarizeSales,
} from "./insights.js";
import type { AiReportsRepo } from "./insights.js";

// Phase 122: the insight tools of the merchant assistant, with a fake repo. The SQL they call is migration 50 (tested in supabase/tests/ai_reports.sql, not run yet).
const NOW = new Date("2026-12-13T12:00:00.000Z");
const q = {} as Queryable;
const ctx = {
  q,
  shopId: "s",
  agentId: "a",
  runId: "r",
  callIndex: 1,
  effectKey: "r:1",
  limits: {},
};

const fake = (over: Partial<AiReportsRepo> = {}): AiReportsRepo & { calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    sales: async (_q, d) => {
      calls.push(`sales ${d}`);
      return [
        { currency: "PKR", status: "completed", orderCount: 4, totalMinor: 40000 },
        { currency: "PKR", status: "confirmed", orderCount: 2, totalMinor: 9000 },
        { currency: "PKR", status: "cancelled", orderCount: 2, totalMinor: 3000 },
      ];
    },
    payments: async (_q, d) => {
      calls.push(`payments ${d}`);
      return [
        {
          currency: "PKR",
          methodKey: "cod",
          status: "confirmed",
          paymentCount: 3,
          amountMinor: 30000,
          oldestCreatedAt: "2026-12-01T00:00:00.000Z",
        },
        {
          currency: "PKR",
          methodKey: "cod",
          status: "pending",
          paymentCount: 1,
          amountMinor: 5000,
          oldestCreatedAt: "2026-12-12T00:00:00.000Z",
        },
        {
          currency: "PKR",
          methodKey: "manual_wallet",
          status: "awaiting_review",
          paymentCount: 2,
          amountMinor: 7000,
          oldestCreatedAt: "2026-12-03T12:00:00.000Z",
        },
        {
          currency: "PKR",
          methodKey: "manual_wallet",
          status: "failed",
          paymentCount: 1,
          amountMinor: 900,
          oldestCreatedAt: null,
        },
      ];
    },
    codCash: async () => {
      calls.push("cod");
      return [
        {
          currency: "PKR",
          unsettledCount: 2,
          unsettledCollectedMinor: 12000,
          oldestUnsettledDeliveredAt: "2026-12-10T12:00:00.000Z",
          onTheWayCount: 1,
          onTheWayDueMinor: 3000,
        },
      ];
    },
    refunds: async (_q, d) => {
      calls.push(`refunds ${d}`);
      return [
        {
          currency: "PKR",
          status: "requested",
          reasonCode: "item_damaged",
          refundCount: 1,
          amountMinor: 1000,
        },
        {
          currency: "PKR",
          status: "completed",
          reasonCode: "item_damaged",
          refundCount: 1,
          amountMinor: 2000,
        },
        {
          currency: "PKR",
          status: "completed",
          reasonCode: "wrong_item",
          refundCount: 2,
          amountMinor: 1500,
        },
        {
          currency: "PKR",
          status: "rejected",
          reasonCode: "wrong_item",
          refundCount: 1,
          amountMinor: 500,
        },
      ];
    },
    returns: async (_q, d) => {
      calls.push(`returns ${d}`);
      return [
        { status: "requested", reasonCode: "item_damaged", returnCount: 1 },
        { status: "closed", reasonCode: "wrong_item", returnCount: 2 },
      ];
    },
    deliveries: async (_q, d) => {
      calls.push(`deliveries ${d}`);
      return [
        {
          method: "courier",
          status: "delivered",
          deliveryCount: 5,
          avgHoursToDelivered: 30.5,
          oldestOpenCreatedAt: null,
          failedAttempts: 1,
        },
        {
          method: "courier",
          status: "in_transit",
          deliveryCount: 2,
          avgHoursToDelivered: null,
          oldestOpenCreatedAt: "2026-12-12T00:00:00.000Z",
          failedAttempts: 0,
        },
        {
          method: "own_rider",
          status: "failed",
          deliveryCount: 1,
          avgHoursToDelivered: null,
          oldestOpenCreatedAt: null,
          failedAttempts: 2,
        },
      ];
    },
    ...over,
  };
};
const run = async (key: string, input: unknown, repo = fake()) => {
  const tool = createInsightTools({ repo, now: () => NOW }).find((t) => t.key === key);
  if (!tool?.execute) throw new Error("no tool " + key);
  const parsed = tool.inputSchema.parse(input);
  const raw = await tool.execute(ctx, parsed);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { out: tool.outputSchema.parse(raw) as Record<string, any>, repo };
};

describe("the tools as definitions", () => {
  it("five read tools that pass the rules of the registry and need the permission of the data they read", () => {
    const tools = createInsightTools({ repo: fake() });
    expect(tools.map((t) => t.key).sort()).toEqual([
      "shop.cod_cash_overview",
      "shop.delivery_overview",
      "shop.payment_overview",
      "shop.refund_overview",
      "shop.sales_summary",
    ]);
    for (const t of tools) {
      expect(() => validateToolDefinition(t), t.key).not.toThrow();
      expect(t.riskClass).toBe("read");
      expect(t.idempotency).toBe("none_read_only");
      expect(t.limits).toEqual([]);
      expect((t.description ?? "").length, t.key).toBeGreaterThan(20);
    }
    const perm = Object.fromEntries(tools.map((t) => [t.key, t.requiredPermission]));
    expect(perm).toEqual({
      "shop.sales_summary": "orders.read",
      "shop.payment_overview": "payments.read",
      "shop.cod_cash_overview": "delivery.read",
      "shop.refund_overview": "payments.read",
      "shop.delivery_overview": "delivery.read",
    });
  });
  it("registers into a registry once, and twice is refused", () => {
    const r = new ToolRegistry();
    registerInsightTools(r, fake());
    expect(r.list()).toHaveLength(5);
    expect(() => registerInsightTools(r, fake())).toThrow();
  });
  it("the input is a strict period of 1 to 366 days (default 30); a shop, an id or a status in the input is refused", () => {
    const t = createInsightTools({ repo: fake() }).find((x) => x.key === "shop.sales_summary");
    expect(t?.inputSchema.parse({})).toEqual({ days: 30 });
    expect(t?.inputSchema.parse({ days: 7 })).toEqual({ days: 7 });
    for (const bad of [
      { days: 0 },
      { days: 367 },
      { days: 1.5 },
      { days: "7" },
      { shop_id: "x" },
      { order_id: "x" },
      { status: "completed" },
      { days: 7, extra: 1 },
    ])
      expect(t?.inputSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    expect(
      createInsightTools({ repo: fake() })
        .find((x) => x.key === "shop.cod_cash_overview")
        ?.inputSchema.safeParse({ days: 7 }).success,
    ).toBe(false);
  });
});

describe("what each tool answers", () => {
  it("sales: completed, open and cancelled by currency, in minor units, with the average and the cancelled share", async () => {
    const { out, repo } = await run("shop.sales_summary", {});
    expect(out["days"]).toBe(30);
    expect(out["currencies"]).toEqual([
      {
        currency: "PKR",
        completed_orders: 4,
        completed_minor: 40000,
        open_orders: 2,
        open_minor: 9000,
        cancelled_orders: 2,
        cancelled_minor: 3000,
        average_completed_minor: 10000,
        cancelled_percent: 25,
      },
    ]);
    expect(repo.calls).toEqual(["sales 30"]);
  });
  it("sales: no completed order means no average, and no order means an empty list", async () => {
    expect(
      summarizeSales([{ currency: "USD", status: "cancelled", orderCount: 1, totalMinor: 500 }], 7)
        .currencies[0],
    ).toMatchObject({ average_completed_minor: null, cancelled_percent: 100 });
    expect(summarizeSales([], 7).currencies).toEqual([]);
  });
  it("payments: a waiting payment is kept apart from confirmed money, with the age of the oldest", async () => {
    const { out } = await run("shop.payment_overview", { days: 14 });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cod = (out["methods"] as any[]).find((m) => m.method_key === "cod");
    expect(cod).toMatchObject({
      confirmed_count: 3,
      confirmed_minor: 30000,
      waiting_count: 1,
      waiting_minor: 5000,
      oldest_waiting_days: 1.5,
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const wallet = (out["methods"] as any[]).find((m) => m.method_key === "manual_wallet");
    expect(wallet).toMatchObject({
      confirmed_count: 0,
      waiting_count: 2,
      awaiting_review_count: 2,
      failed_or_cancelled_count: 1,
      oldest_waiting_days: 10,
    });
  });
  it("cash on delivery: unsettled cash and cash on the road, with the age of the oldest unsettled", async () => {
    const { out } = await run("shop.cod_cash_overview", {});
    expect(out["currencies"]).toEqual([
      {
        currency: "PKR",
        unsettled_count: 2,
        unsettled_collected_minor: 12000,
        oldest_unsettled_days: 3,
        on_the_way_count: 1,
        on_the_way_due_minor: 3000,
      },
    ]);
  });
  it("refunds: counts by state, top reasons without the rejected ones, and a percent of completed orders", async () => {
    const { out, repo } = await run("shop.refund_overview", { days: 60 });
    expect(out["refunds"]).toEqual([
      {
        currency: "PKR",
        requested_count: 1,
        in_progress_count: 0,
        completed_count: 3,
        completed_minor: 3500,
        rejected_count: 1,
        failed_count: 0,
        top_reasons: [
          { reason_code: "item_damaged", count: 2 },
          { reason_code: "wrong_item", count: 2 },
        ],
        refund_percent_of_completed_orders: 100,
      },
    ]);
    expect(out["returns"]).toEqual({
      requested: 1,
      approved: 0,
      received: 0,
      closed: 2,
      rejected: 0,
      top_reasons: [
        { reason_code: "wrong_item", count: 2 },
        { reason_code: "item_damaged", count: 1 },
      ],
    });
    expect([...repo.calls].sort()).toEqual(["refunds 60", "returns 60", "sales 60"]);
  });
  it("refunds: no completed order means no percent", () => {
    expect(
      summarizeRefunds(
        [
          {
            currency: "PKR",
            status: "requested",
            reasonCode: "wrong_item",
            refundCount: 1,
            amountMinor: 100,
          },
        ],
        [],
        [],
        7,
      ).refunds[0]?.refund_percent_of_completed_orders,
    ).toBe(null);
  });
  it("deliveries: by method, with the average time and the age of the oldest open one", async () => {
    const { out } = await run("shop.delivery_overview", {});
    expect(out["methods"]).toEqual([
      {
        method: "courier",
        total: 7,
        delivered: 5,
        failed: 0,
        returned: 0,
        cancelled: 0,
        open: 2,
        avg_hours_to_delivered: 30.5,
        failed_attempts: 1,
        oldest_open_hours: 36,
      },
      {
        method: "own_rider",
        total: 1,
        delivered: 0,
        failed: 1,
        returned: 0,
        cancelled: 0,
        open: 0,
        avg_hours_to_delivered: null,
        failed_attempts: 2,
        oldest_open_hours: null,
      },
    ]);
  });
  it("an empty shop gives empty, valid answers", () => {
    expect(summarizePayments([], 7, NOW).methods).toEqual([]);
    expect(summarizeCodCash([], NOW).currencies).toEqual([]);
    expect(summarizeDeliveries([], 7, NOW).methods).toEqual([]);
  });
  it("a result stays small", async () => {
    for (const [k, i] of [
      ["shop.sales_summary", {}],
      ["shop.payment_overview", {}],
      ["shop.cod_cash_overview", {}],
      ["shop.refund_overview", {}],
      ["shop.delivery_overview", {}],
    ] as const) {
      expect(JSON.stringify((await run(k, i)).out).length, k).toBeLessThan(4000);
    }
  });
});

describe("the real repo", () => {
  it("calls only the report functions with the period, and turns text numbers into numbers", async () => {
    const seen: { sql: string; values: unknown[] }[] = [];
    const db: Queryable = {
      query: async (sql: string, values?: unknown[]) => {
        seen.push({ sql, values: values ?? [] });
        return {
          rows: [
            { currency: "PKR", status: "completed", order_count: "3", total_minor: "9000" },
          ] as never[],
          rowCount: 1,
        };
      },
    };
    expect(await pgAiReportsRepo.sales(db, 7)).toEqual([
      { currency: "PKR", status: "completed", orderCount: 3, totalMinor: 9000 },
    ]);
    expect(seen[0]).toEqual({
      sql: "select currency, status, order_count, total_minor from private.ai_report_sales($1)",
      values: [7],
    });
    const src = readFileSync(new URL("./insights.ts", import.meta.url), "utf8").replace(
      /\/\*[\s\S]*?\*\//g,
      "",
    );
    const sqls = [...src.matchAll(/"(select [^"]*)"/g)].map((m) => m[1] as string);
    expect(sqls).toHaveLength(6);
    for (const s of sqls) expect(s).toMatch(/from private\.ai_report_[a-z_]+\(/);
    expect(src).not.toMatch(/\b(insert|update|delete)\s+(into|from)?\s*public\./i);
    expect(src).not.toMatch(/public\./);
  });
  it("the worker registers the tools once at startup, and the API does not", () => {
    const worker = readFileSync(new URL("../../../worker.ts", import.meta.url), "utf8");
    expect(worker).toContain("registerInsightTools(toolRegistry);");
    expect(readFileSync(new URL("../../../server.ts", import.meta.url), "utf8")).not.toContain(
      "registerInsightTools",
    );
  });
});
