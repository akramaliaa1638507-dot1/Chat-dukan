import { describe, expect, it } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { webhookEventsHandler } from "./webhook-events-handler.js";

const ctx = {
  shopId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  customerId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  now: new Date("2026-11-11T10:00:00Z"),
};

function recorder(rows: unknown[] = [], rowCount = 0) {
  const calls: { text: string; values: unknown[] }[] = [];
  const q = {
    query: (text: string, values: unknown[] = []) => {
      calls.push({ text, values });
      return Promise.resolve({ rows: rows as never[], rowCount });
    },
  } as unknown as Queryable;
  return { q, calls };
}

describe("webhook events handler", () => {
  it("is named in the data map as private.webhook_events and can erase", () => {
    expect(webhookEventsHandler.tables).toEqual(["private.webhook_events"]);
    expect(webhookEventsHandler.erase).toBeDefined();
  });

  it("exports only this shop's events of this customer, capped, with dates as text", async () => {
    const { q, calls } = recorder([
      {
        provider_key: "test_hook",
        event_type: "message",
        received_at: new Date("2026-11-10T10:00:00Z"),
        status: "processed",
        payload: { a: 1 },
        payload_purged_at: null,
      },
    ]);
    const out = (await webhookEventsHandler.export(q, ctx)) as { received_at: string }[];
    expect(out[0]?.received_at).toBe("2026-11-10T10:00:00.000Z");
    expect(calls[0]?.values).toEqual([ctx.shopId, ctx.customerId]);
    expect(calls[0]?.text).toContain("shop_id = $1 and customer_id = $2");
    expect(calls[0]?.text).toContain("limit 1000");
  });

  it("erase blanks the payload (never deletes the row) and only for this shop and customer", async () => {
    const { q, calls } = recorder([], 3);
    expect(await webhookEventsHandler.erase!(q, ctx)).toEqual({ webhook_payloads_blanked: 3 });
    const sql = calls[0]?.text ?? "";
    expect(sql).toContain("update private.webhook_events");
    expect(sql).toContain("payload = '{}'::jsonb");
    expect(sql).toContain("shop_id = $1 and customer_id = $2");
    expect(sql).not.toMatch(/delete/i);
    expect(calls[0]?.values).toEqual([ctx.shopId, ctx.customerId]);
  });
});
