import { z } from "zod";
import type { Queryable } from "../../../db/pool.js";
import type { ToolDefinition, ToolRegistry } from "./registry.js";

/**
 * Phase 122 (old name 39A, part 2): the INSIGHT TOOLS of the merchant assistant (docs/05 section 8, level 0). Five read tools that turn the six database reports of
 * phase 121 into short, honest summaries the model can talk about: sales, payments, cash on delivery, refunds and returns, deliveries.
 *   - read only (`riskClass: "read"`): no write, no proposal, no external call; the executor runs them in the AI transaction of the shop of the run;
 *   - the numbers are computed HERE, in code, from the reports (counts, sums, averages, rates). The model never does the arithmetic and never sees a row that
 *     could name a person: the reports hold no id, no name, no contact and no free text;
 *   - every amount is in MINOR units with its currency; a recorded figure keeps its state (completed, open, cancelled, waiting, confirmed), so the model can
 *     say "recorded as" and never presents a waiting payment as money received;
 *   - each tool needs the permission of the data it reads from the person the assistant works for (orders.read, payments.read, delivery.read);
 *   - the tools are registered with `registerInsightTools` by the worker. A shop still has to GRANT each tool to its assistant (ai_tool_grants), as for any tool.
 */
export interface SalesRow {
  currency: string;
  status: string;
  orderCount: number;
  totalMinor: number;
}
export interface PaymentRow {
  currency: string;
  methodKey: string;
  status: string;
  paymentCount: number;
  amountMinor: number;
  oldestCreatedAt: string | null;
}
export interface CodCashRow {
  currency: string;
  unsettledCount: number;
  unsettledCollectedMinor: number;
  oldestUnsettledDeliveredAt: string | null;
  onTheWayCount: number;
  onTheWayDueMinor: number;
}
export interface RefundRow {
  currency: string;
  status: string;
  reasonCode: string;
  refundCount: number;
  amountMinor: number;
}
export interface ReturnRow {
  status: string;
  reasonCode: string;
  returnCount: number;
}
export interface DeliveryRow {
  method: string;
  status: string;
  deliveryCount: number;
  avgHoursToDelivered: number | null;
  oldestOpenCreatedAt: string | null;
  failedAttempts: number;
}

export interface AiReportsRepo {
  sales(q: Queryable, days: number): Promise<SalesRow[]>;
  payments(q: Queryable, days: number): Promise<PaymentRow[]>;
  codCash(q: Queryable): Promise<CodCashRow[]>;
  refunds(q: Queryable, days: number): Promise<RefundRow[]>;
  returns(q: Queryable, days: number): Promise<ReturnRow[]>;
  deliveries(q: Queryable, days: number): Promise<DeliveryRow[]>;
}

const n = (v: unknown): number => Number(v);
const nOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const iso = (v: unknown): string | null =>
  v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v);

export const pgAiReportsRepo: AiReportsRepo = {
  async sales(q, days) {
    const { rows } = await q.query<{
      currency: string;
      status: string;
      order_count: string;
      total_minor: string;
    }>("select currency, status, order_count, total_minor from private.ai_report_sales($1)", [
      days,
    ]);
    return rows.map((r) => ({
      currency: r.currency,
      status: r.status,
      orderCount: n(r.order_count),
      totalMinor: n(r.total_minor),
    }));
  },
  async payments(q, days) {
    const { rows } = await q.query<{
      currency: string;
      method_key: string;
      status: string;
      payment_count: string;
      amount_minor: string;
      oldest_created_at: Date | string | null;
    }>(
      "select currency, method_key, status, payment_count, amount_minor, oldest_created_at from private.ai_report_payments($1)",
      [days],
    );
    return rows.map((r) => ({
      currency: r.currency,
      methodKey: r.method_key,
      status: r.status,
      paymentCount: n(r.payment_count),
      amountMinor: n(r.amount_minor),
      oldestCreatedAt: iso(r.oldest_created_at),
    }));
  },
  async codCash(q) {
    const { rows } = await q.query<{
      currency: string;
      unsettled_count: string;
      unsettled_collected_minor: string;
      oldest_unsettled_delivered_at: Date | string | null;
      on_the_way_count: string;
      on_the_way_due_minor: string;
    }>(
      "select currency, unsettled_count, unsettled_collected_minor, oldest_unsettled_delivered_at, on_the_way_count, on_the_way_due_minor from private.ai_report_cod_cash()",
    );
    return rows.map((r) => ({
      currency: r.currency,
      unsettledCount: n(r.unsettled_count),
      unsettledCollectedMinor: n(r.unsettled_collected_minor),
      oldestUnsettledDeliveredAt: iso(r.oldest_unsettled_delivered_at),
      onTheWayCount: n(r.on_the_way_count),
      onTheWayDueMinor: n(r.on_the_way_due_minor),
    }));
  },
  async refunds(q, days) {
    const { rows } = await q.query<{
      currency: string;
      status: string;
      reason_code: string;
      refund_count: string;
      amount_minor: string;
    }>(
      "select currency, status, reason_code, refund_count, amount_minor from private.ai_report_refunds($1)",
      [days],
    );
    return rows.map((r) => ({
      currency: r.currency,
      status: r.status,
      reasonCode: r.reason_code,
      refundCount: n(r.refund_count),
      amountMinor: n(r.amount_minor),
    }));
  },
  async returns(q, days) {
    const { rows } = await q.query<{ status: string; reason_code: string; return_count: string }>(
      "select status, reason_code, return_count from private.ai_report_returns($1)",
      [days],
    );
    return rows.map((r) => ({
      status: r.status,
      reasonCode: r.reason_code,
      returnCount: n(r.return_count),
    }));
  },
  async deliveries(q, days) {
    const { rows } = await q.query<{
      method: string;
      status: string;
      delivery_count: string;
      avg_hours_to_delivered: string | null;
      oldest_open_created_at: Date | string | null;
      failed_attempts: string;
    }>(
      "select method, status, delivery_count, avg_hours_to_delivered, oldest_open_created_at, failed_attempts from private.ai_report_deliveries($1)",
      [days],
    );
    return rows.map((r) => ({
      method: r.method,
      status: r.status,
      deliveryCount: n(r.delivery_count),
      avgHoursToDelivered: nOrNull(r.avg_hours_to_delivered),
      oldestOpenCreatedAt: iso(r.oldest_open_created_at),
      failedAttempts: n(r.failed_attempts),
    }));
  },
};

// ---------------------------------------------------------------- pure summaries (the arithmetic is ours, never the model's)
const round1 = (x: number): number => Math.round(x * 10) / 10;
const percent = (part: number, whole: number): number | null =>
  whole === 0 ? null : round1((part / whole) * 100);
const daysBetween = (from: string | null, now: Date): number | null =>
  from === null
    ? null
    : Math.max(0, round1((now.getTime() - new Date(from).getTime()) / 86_400_000));
const hoursBetween = (from: string | null, now: Date): number | null =>
  from === null
    ? null
    : Math.max(0, round1((now.getTime() - new Date(from).getTime()) / 3_600_000));
const OPEN_ORDER = new Set([
  "awaiting_confirmation",
  "awaiting_approval",
  "accepted",
  "confirmed",
  "fulfilling",
]);
const WAITING_PAYMENT = new Set(["pending", "awaiting_review", "authorized"]);
const CONFIRMED_PAYMENT = new Set(["confirmed", "partially_refunded"]);
const OPEN_DELIVERY = new Set(["requested", "assigned", "picked_up", "in_transit"]);

export function summarizeSales(rows: readonly SalesRow[], days: number) {
  const by = new Map<
    string,
    {
      completed_orders: number;
      completed_minor: number;
      open_orders: number;
      open_minor: number;
      cancelled_orders: number;
      cancelled_minor: number;
    }
  >();
  for (const r of rows) {
    const c = by.get(r.currency) ?? {
      completed_orders: 0,
      completed_minor: 0,
      open_orders: 0,
      open_minor: 0,
      cancelled_orders: 0,
      cancelled_minor: 0,
    };
    if (r.status === "completed") {
      c.completed_orders += r.orderCount;
      c.completed_minor += r.totalMinor;
    } else if (r.status === "cancelled") {
      c.cancelled_orders += r.orderCount;
      c.cancelled_minor += r.totalMinor;
    } else if (OPEN_ORDER.has(r.status)) {
      c.open_orders += r.orderCount;
      c.open_minor += r.totalMinor;
    }
    by.set(r.currency, c);
  }
  return {
    days,
    currencies: [...by.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([currency, c]) => ({
        currency,
        ...c,
        average_completed_minor:
          c.completed_orders === 0 ? null : Math.round(c.completed_minor / c.completed_orders),
        cancelled_percent: percent(
          c.cancelled_orders,
          c.completed_orders + c.cancelled_orders + c.open_orders,
        ),
      })),
  };
}

export function summarizePayments(rows: readonly PaymentRow[], days: number, now: Date) {
  const by = new Map<
    string,
    {
      currency: string;
      method_key: string;
      confirmed_count: number;
      confirmed_minor: number;
      waiting_count: number;
      waiting_minor: number;
      awaiting_review_count: number;
      oldest_waiting: string | null;
      refunded_count: number;
      failed_or_cancelled_count: number;
    }
  >();
  for (const r of rows) {
    const k = `${r.currency}|${r.methodKey}`;
    const c = by.get(k) ?? {
      currency: r.currency,
      method_key: r.methodKey,
      confirmed_count: 0,
      confirmed_minor: 0,
      waiting_count: 0,
      waiting_minor: 0,
      awaiting_review_count: 0,
      oldest_waiting: null,
      refunded_count: 0,
      failed_or_cancelled_count: 0,
    };
    if (CONFIRMED_PAYMENT.has(r.status)) {
      c.confirmed_count += r.paymentCount;
      c.confirmed_minor += r.amountMinor;
    } else if (WAITING_PAYMENT.has(r.status)) {
      c.waiting_count += r.paymentCount;
      c.waiting_minor += r.amountMinor;
      if (r.status === "awaiting_review") c.awaiting_review_count += r.paymentCount;
      if (
        r.oldestCreatedAt !== null &&
        (c.oldest_waiting === null || r.oldestCreatedAt < c.oldest_waiting)
      )
        c.oldest_waiting = r.oldestCreatedAt;
    } else if (r.status === "refunded") c.refunded_count += r.paymentCount;
    else c.failed_or_cancelled_count += r.paymentCount;
    by.set(k, c);
  }
  return {
    days,
    methods: [...by.values()]
      .sort(
        (a, b) => a.currency.localeCompare(b.currency) || a.method_key.localeCompare(b.method_key),
      )
      .map(({ oldest_waiting, ...c }) => ({
        ...c,
        oldest_waiting_days: daysBetween(oldest_waiting, now),
      })),
  };
}

export function summarizeCodCash(rows: readonly CodCashRow[], now: Date) {
  return {
    currencies: rows.map((r) => ({
      currency: r.currency,
      unsettled_count: r.unsettledCount,
      unsettled_collected_minor: r.unsettledCollectedMinor,
      oldest_unsettled_days: daysBetween(r.oldestUnsettledDeliveredAt, now),
      on_the_way_count: r.onTheWayCount,
      on_the_way_due_minor: r.onTheWayDueMinor,
    })),
  };
}

export function summarizeRefunds(
  refunds: readonly RefundRow[],
  returns: readonly ReturnRow[],
  sales: readonly SalesRow[],
  days: number,
) {
  const by = new Map<
    string,
    {
      requested_count: number;
      in_progress_count: number;
      completed_count: number;
      completed_minor: number;
      rejected_count: number;
      failed_count: number;
      reasons: Map<string, number>;
    }
  >();
  for (const r of refunds) {
    const c = by.get(r.currency) ?? {
      requested_count: 0,
      in_progress_count: 0,
      completed_count: 0,
      completed_minor: 0,
      rejected_count: 0,
      failed_count: 0,
      reasons: new Map(),
    };
    if (r.status === "requested") c.requested_count += r.refundCount;
    else if (r.status === "approved" || r.status === "processing")
      c.in_progress_count += r.refundCount;
    else if (r.status === "completed") {
      c.completed_count += r.refundCount;
      c.completed_minor += r.amountMinor;
    } else if (r.status === "rejected") c.rejected_count += r.refundCount;
    else if (r.status === "failed") c.failed_count += r.refundCount;
    if (r.status !== "rejected" && r.status !== "failed")
      c.reasons.set(r.reasonCode, (c.reasons.get(r.reasonCode) ?? 0) + r.refundCount);
    by.set(r.currency, c);
  }
  const completedOrders = (currency: string) =>
    sales
      .filter((s) => s.currency === currency && s.status === "completed")
      .reduce((a, s) => a + s.orderCount, 0);
  const rets = { requested: 0, approved: 0, received: 0, closed: 0, rejected: 0 } as Record<
    string,
    number
  >;
  const retReasons = new Map<string, number>();
  for (const r of returns) {
    rets[r.status] = (rets[r.status] ?? 0) + r.returnCount;
    if (r.status !== "rejected")
      retReasons.set(r.reasonCode, (retReasons.get(r.reasonCode) ?? 0) + r.returnCount);
  }
  const top = (m: Map<string, number>) =>
    [...m.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 8)
      .map(([reason_code, count]) => ({ reason_code, count }));
  return {
    days,
    refunds: [...by.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([currency, c]) => ({
        currency,
        requested_count: c.requested_count,
        in_progress_count: c.in_progress_count,
        completed_count: c.completed_count,
        completed_minor: c.completed_minor,
        rejected_count: c.rejected_count,
        failed_count: c.failed_count,
        top_reasons: top(c.reasons),
        // Refunds that were not turned down, against the orders completed in the same period. A rate over a small number of orders says little.
        refund_percent_of_completed_orders: percent(
          c.requested_count + c.in_progress_count + c.completed_count,
          completedOrders(currency),
        ),
      })),
    returns: {
      requested: rets["requested"] ?? 0,
      approved: rets["approved"] ?? 0,
      received: rets["received"] ?? 0,
      closed: rets["closed"] ?? 0,
      rejected: rets["rejected"] ?? 0,
      top_reasons: top(retReasons),
    },
  };
}

export function summarizeDeliveries(rows: readonly DeliveryRow[], days: number, now: Date) {
  const by = new Map<
    string,
    {
      method: string;
      total: number;
      delivered: number;
      failed: number;
      returned: number;
      cancelled: number;
      open: number;
      avg_hours_to_delivered: number | null;
      oldest_open: string | null;
      failed_attempts: number;
    }
  >();
  for (const r of rows) {
    const c = by.get(r.method) ?? {
      method: r.method,
      total: 0,
      delivered: 0,
      failed: 0,
      returned: 0,
      cancelled: 0,
      open: 0,
      avg_hours_to_delivered: null,
      oldest_open: null,
      failed_attempts: 0,
    };
    c.total += r.deliveryCount;
    c.failed_attempts += r.failedAttempts;
    if (r.status === "delivered") {
      c.delivered += r.deliveryCount;
      c.avg_hours_to_delivered = r.avgHoursToDelivered;
    } else if (r.status === "failed") c.failed += r.deliveryCount;
    else if (r.status === "returned") c.returned += r.deliveryCount;
    else if (r.status === "cancelled") c.cancelled += r.deliveryCount;
    else if (OPEN_DELIVERY.has(r.status)) {
      c.open += r.deliveryCount;
      if (
        r.oldestOpenCreatedAt !== null &&
        (c.oldest_open === null || r.oldestOpenCreatedAt < c.oldest_open)
      )
        c.oldest_open = r.oldestOpenCreatedAt;
    }
    by.set(r.method, c);
  }
  return {
    days,
    methods: [...by.values()]
      .sort((a, b) => a.method.localeCompare(b.method))
      .map(({ oldest_open, ...c }) => ({
        ...c,
        oldest_open_hours: hoursBetween(oldest_open, now),
      })),
  };
}

// ---------------------------------------------------------------- tools
const days = z.number().int().min(1).max(366).default(30);
const periodInput = z.object({ days }).strict();
const noInput = z.object({}).strict();
const count = z.number().int().min(0);
const minor = z.number().int().min(0);
const maybe = z.number().min(0).nullable();
const reasons = z.array(z.object({ reason_code: z.string(), count }));

const salesOut = z.object({
  days: count,
  currencies: z.array(
    z.object({
      currency: z.string(),
      completed_orders: count,
      completed_minor: minor,
      open_orders: count,
      open_minor: minor,
      cancelled_orders: count,
      cancelled_minor: minor,
      average_completed_minor: minor.nullable(),
      cancelled_percent: maybe,
    }),
  ),
});
const paymentsOut = z.object({
  days: count,
  methods: z.array(
    z.object({
      currency: z.string(),
      method_key: z.string(),
      confirmed_count: count,
      confirmed_minor: minor,
      waiting_count: count,
      waiting_minor: minor,
      awaiting_review_count: count,
      refunded_count: count,
      failed_or_cancelled_count: count,
      oldest_waiting_days: maybe,
    }),
  ),
});
const codOut = z.object({
  currencies: z.array(
    z.object({
      currency: z.string(),
      unsettled_count: count,
      unsettled_collected_minor: minor,
      oldest_unsettled_days: maybe,
      on_the_way_count: count,
      on_the_way_due_minor: minor,
    }),
  ),
});
const refundsOut = z.object({
  days: count,
  refunds: z.array(
    z.object({
      currency: z.string(),
      requested_count: count,
      in_progress_count: count,
      completed_count: count,
      completed_minor: minor,
      rejected_count: count,
      failed_count: count,
      top_reasons: reasons,
      refund_percent_of_completed_orders: maybe,
    }),
  ),
  returns: z.object({
    requested: count,
    approved: count,
    received: count,
    closed: count,
    rejected: count,
    top_reasons: reasons,
  }),
});
const deliveriesOut = z.object({
  days: count,
  methods: z.array(
    z.object({
      method: z.string(),
      total: count,
      delivered: count,
      failed: count,
      returned: count,
      cancelled: count,
      open: count,
      avg_hours_to_delivered: maybe,
      failed_attempts: count,
      oldest_open_hours: maybe,
    }),
  ),
});

const dayArg = (input: unknown): number => periodInput.parse(input).days;

export function createInsightTools(deps: {
  repo: AiReportsRepo;
  now?: () => Date;
}): ToolDefinition[] {
  const { repo } = deps;
  const now = deps.now ?? (() => new Date());
  const read = {
    scope: "shop",
    riskClass: "read",
    limits: [],
    idempotency: "none_read_only",
  } as const;
  return [
    {
      ...read,
      key: "shop.sales_summary",
      requiredPermission: "orders.read",
      inputSchema: periodInput,
      outputSchema: salesOut,
      description:
        "Orders of the last days (default 30) by currency: completed, still open and cancelled, with totals in minor units and the average completed order.",
      execute: async (ctx, input) => {
        const d = dayArg(input);
        return summarizeSales(await repo.sales(ctx.q, d), d);
      },
    },
    {
      ...read,
      key: "shop.payment_overview",
      requiredPermission: "payments.read",
      inputSchema: periodInput,
      outputSchema: paymentsOut,
      description:
        "Payments by currency and method: confirmed, still waiting (with the age of the oldest) and failed. A waiting payment is not money received.",
      execute: async (ctx, input) => {
        const d = dayArg(input);
        return summarizePayments(await repo.payments(ctx.q, d), d, now());
      },
    },
    {
      ...read,
      key: "shop.cod_cash_overview",
      requiredPermission: "delivery.read",
      inputSchema: noInput,
      outputSchema: codOut,
      description:
        "Cash on delivery by currency: cash collected by riders or couriers but not yet settled, and cash still out on the road.",
      execute: async (ctx) => summarizeCodCash(await repo.codCash(ctx.q), now()),
    },
    {
      ...read,
      key: "shop.refund_overview",
      requiredPermission: "payments.read",
      inputSchema: periodInput,
      outputSchema: refundsOut,
      description:
        "Refunds and returns of the last days (default 30): counts by state and top reasons, completed refund amounts, and refunds as a percent of completed orders.",
      execute: async (ctx, input) => {
        const d = dayArg(input);
        const [rf, rt, sl] = await Promise.all([
          repo.refunds(ctx.q, d),
          repo.returns(ctx.q, d),
          repo.sales(ctx.q, d),
        ]);
        return summarizeRefunds(rf, rt, sl, d);
      },
    },
    {
      ...read,
      key: "shop.delivery_overview",
      requiredPermission: "delivery.read",
      inputSchema: periodInput,
      outputSchema: deliveriesOut,
      description:
        "Deliveries of the last days (default 30) by method: delivered, failed, returned, cancelled and still open, average hours to deliver, and the age of the oldest open one.",
      execute: async (ctx, input) => {
        const d = dayArg(input);
        return summarizeDeliveries(await repo.deliveries(ctx.q, d), d, now());
      },
    },
  ];
}

/** Registers the five insight tools. Called once at startup of the worker, which runs the assistant. */
export function registerInsightTools(
  registry: ToolRegistry,
  repo: AiReportsRepo = pgAiReportsRepo,
): void {
  for (const tool of createInsightTools({ repo })) registry.register(tool);
}
