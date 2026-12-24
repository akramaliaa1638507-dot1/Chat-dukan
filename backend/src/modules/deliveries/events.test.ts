import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RetryLaterError } from "../../jobs/errors.js";
import { createOutboxHandlerRegistry } from "../../jobs/registry.js";
import { HttpError } from "../../problem.js";
import {
  DELIVERY_EVENT_TYPES,
  DELIVERY_EVENT_TYPES_WITH_LISTENER,
  deliveryEventAckHandlers,
  deliveryEventHandlers,
} from "./events.js";

// Phase 118 and 119: two delivery events are acknowledged, four make the order and the payment react.
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORDER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DELIVERY = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function setup(fail?: { fn: string; err: unknown }) {
  const calls: string[] = [];
  const step =
    (name: string) =>
    async (...a: unknown[]) => {
      calls.push(
        `${name} ${a
          .slice(0, 3)
          .map((x) => JSON.stringify(x))
          .join(" ")}`,
      );
      if (fail?.fn === name) throw fail.err;
      return { moved: true, committed: true, completed: true, confirmed: true };
    };
  const entries = deliveryEventHandlers({
    fulfilment: {
      startFulfilling: step("start") as never,
      commitDelivered: step("commit") as never,
      completeIfPaid: step("complete") as never,
    },
    payments: { confirmCodForDelivery: step("confirmCod") as never },
  });
  const run = (type: string, payload: Record<string, unknown>) =>
    entries
      .find((e) => e.eventType === type)
      ?.handler({ shopId: SHOP, event: { id: "evt-1", payload } } as never);
  return { calls, entries, run };
}
const base = { order_id: ORDER, delivery_id: DELIVERY };

describe("delivery event handlers", () => {
  it("each type has exactly one handler: two acknowledged, four real, and the registry accepts them", () => {
    expect(deliveryEventAckHandlers.map((h) => h.eventType).sort()).toEqual([
      "delivery.failed",
      "delivery.requested",
    ]);
    expect([...DELIVERY_EVENT_TYPES_WITH_LISTENER].sort()).toEqual([
      "delivery.booked",
      "delivery.cod_settled",
      "delivery.delivered",
      "delivery.status_changed",
    ]);
    const { entries } = setup();
    const reg = createOutboxHandlerRegistry([...deliveryEventAckHandlers, ...entries]);
    expect(
      reg
        .list()
        .map((h) => h.eventType)
        .sort(),
    ).toEqual([...DELIVERY_EVENT_TYPES].sort());
    for (const t of DELIVERY_EVENT_TYPES) expect(reg.get(t)?.ai).toBe(false);
  });
  it("a booked delivery, a pick up and a start of the journey start fulfilling; the other statuses do not", async () => {
    const s = setup();
    await s.run("delivery.booked", { ...base, status: "assigned" });
    await s.run("delivery.status_changed", { ...base, status: "picked_up" });
    await s.run("delivery.status_changed", { ...base, status: "in_transit" });
    expect(s.calls).toHaveLength(3);
    for (const st of ["assigned", "delivered", "failed", "returned", "cancelled"])
      await s.run("delivery.status_changed", { ...base, status: st });
    expect(s.calls).toHaveLength(3);
    expect(s.calls[0]).toBe(`start "${SHOP}" "${ORDER}" "evt-1"`);
  });
  it("delivered: fulfilling, stock sold, completed when paid, in that order", async () => {
    const s = setup();
    await s.run("delivery.delivered", { ...base, status: "delivered" });
    expect(s.calls.map((c) => c.split(" ")[0])).toEqual(["start", "commit", "complete"]);
  });
  it("settled: the cash payment is confirmed with the collected cash, then the order is completed when paid", async () => {
    const s = setup();
    await s.run("delivery.cod_settled", {
      ...base,
      cod_due_minor: 5000,
      cod_collected_minor: 5000,
    });
    expect(s.calls).toEqual([
      `confirmCod "${SHOP}" "${ORDER}" ${JSON.stringify({ deliveryId: DELIVERY, collectedMinor: 5000 })}`,
      `complete "${SHOP}" "${ORDER}" "evt-1"`,
    ]);
  });
  it("an event without ids, or a settlement without the collected cash, does nothing", async () => {
    const s = setup();
    await s.run("delivery.delivered", { order_id: "x", delivery_id: DELIVERY });
    await s.run("delivery.booked", {});
    await s.run("delivery.cod_settled", { ...base, cod_collected_minor: "5000" });
    await s.run("delivery.cod_settled", { ...base });
    expect(s.calls).toEqual([]);
  });
  it("a version conflict is tried again later; a missing order ends the event; anything else goes to the retry policy", async () => {
    await expect(
      setup({ fn: "start", err: new HttpError(409, "version_conflict", "x") }).run(
        "delivery.booked",
        base,
      ),
    ).rejects.toBeInstanceOf(RetryLaterError);
    await expect(
      setup({ fn: "commit", err: new HttpError(404, "order_not_found", "x") }).run(
        "delivery.delivered",
        base,
      ),
    ).resolves.toBeUndefined();
    await expect(
      setup({ fn: "complete", err: new Error("db down") }).run("delivery.delivered", base),
    ).rejects.toThrow("db down");
  });
  it("a failed or requested delivery is acknowledged and nothing else", async () => {
    for (const e of deliveryEventAckHandlers)
      await expect(e.handler({} as never)).resolves.toBeUndefined();
  });
  it("the worker registers both lists, and the handlers never write an order or a payment themselves", () => {
    const w = readFileSync(new URL("../../worker.ts", import.meta.url), "utf8");
    expect(w).toContain("...deliveryEventAckHandlers,");
    expect(w).toContain("...deliveryEventHandlers({ fulfilment: createFulfilmentService(");
    const src = readFileSync(new URL("./events.ts", import.meta.url), "utf8").replace(
      /\/\*[\s\S]*?\*\//g,
      "",
    );
    expect(src).not.toMatch(/\.query\(|inJobTx|inShopTx|\/repo\.js/);
  });
});
