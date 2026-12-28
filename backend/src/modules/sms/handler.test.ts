import { describe, expect, it, vi } from "vitest";
import type { OutboxJobContext } from "../../jobs/registry.js";
import { createOrderSmsHandler, smsEventOf, withOrderSms } from "./handler.js";

const row = { enabled: true, language: "en", approved_at: new Date(), consented: true, phone: "+923001234567", shop_name: "Ali Store", order_ref: "7" };
const ctx = (found: object | null) =>
  ({
    shopId: "s1",
    event: { eventType: "order.accepted", payload: { order_id: "o1" } },
    inTx: async (fn: (q: unknown) => unknown) => fn({ query: async (sql: string) => ({ rows: sql.startsWith("select") && found ? [found] : [], rowCount: 1 }) }),
  }) as unknown as OutboxJobContext;

describe("order sms handler", () => {
  it("maps events", () => {
    expect(smsEventOf("delivery.status_changed", { status: "in_transit" })).toBe("out_for_delivery");
    expect(smsEventOf("delivery.status_changed", { status: "assigned" })).toBeNull();
  });
  it("sends for a consented customer only", async () => {
    const send = vi.fn(async () => undefined);
    await createOrderSmsHandler({ send })(ctx({ ...row, consented: false }));
    await createOrderSmsHandler({ send })(ctx(null));
    expect(send).not.toHaveBeenCalled();
    await createOrderSmsHandler({ send })(ctx(row));
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("changes nothing without a sender", () => {
    const entry = { eventType: "order.accepted", handler: async () => undefined };
    expect(withOrderSms([entry], null)[0]).toBe(entry);
  });
});
