import { describe, expect, it } from "vitest";
import { HttpError } from "../../problem.js";
import {
  MERCHANT,
  NOW,
  ORDER,
  ORDER_DRAFT,
  ORDER_PREPAID,
  RIDER,
  RIDER2,
  SHOP,
  STAFF,
  makeFake,
} from "./fake-repo.test-support.js";
import { createDeliveriesService, mapDeliveryDbError } from "./service.js";
import type { DeliveryOpener } from "./service.js";

// Phase 117: the delivery service with an in-memory repo. The SQL and the trigger are tested in supabase/tests/deliveries.sql.
void NOW;
const svc = (opts: { courierKnown?: boolean } = {}) => {
  const f = makeFake(opts);
  return {
    f,
    s: createDeliveriesService({
      tx: f.tx,
      repo: f.repo,
      outbox: f.outbox,
      ...(f.courierKnown ? { courierKnown: f.courierKnown } : {}),
    }),
  };
};
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof HttpError ? e.code : "other";
  }
};
const status = async (p: Promise<unknown>): Promise<number | string> => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof HttpError ? e.status : "other";
  }
};
const merchant: DeliveryOpener = { kind: "merchant", userId: MERCHANT };
const system: DeliveryOpener = { kind: "system" };
const own = (over: Record<string, unknown> = {}) => ({
  method: "own_rider",
  idempotencyKey: "del-key-0001",
  ...over,
});
const courier = (over: Record<string, unknown> = {}) => ({
  method: "courier",
  courierKey: "tcs",
  idempotencyKey: "del-key-c001",
  ...over,
});
const v = (n: number) => ({ expectedVersion: n });

/** An own rider delivery of the cash order, assigned to RIDER and in transit. */
async function inTransit(s: ReturnType<typeof svc>["s"], orderId = ORDER) {
  const d = (
    await s.open(merchant, SHOP, orderId, own({ idempotencyKey: `del-key-${orderId.slice(-4)}` }))
  ).delivery;
  const a = await s.assign(MERCHANT, SHOP, d.id, {
    expectedVersion: d.version,
    assigneeUserId: RIDER,
  });
  const p = await s.pickUp(RIDER, SHOP, d.id, v(a.version));
  return s.startTransit(RIDER, SHOP, d.id, v(p.version));
}

describe("open", () => {
  it("opens a delivery for a confirmed order with the order's currency and the cash due, writes an event and one audit row", async () => {
    const { f, s } = svc();
    const r = await s.open(merchant, SHOP, ORDER, own());
    expect(r.created).toBe(true);
    expect(r.delivery).toMatchObject({
      orderId: ORDER,
      method: "own_rider",
      status: "requested",
      currency: "PKR",
      codAmountMinor: 5000,
      version: 1,
      assigneeUserId: null,
    });
    expect(f.state.audits).toEqual(["delivery.open"]);
    expect(f.state.events.map((e) => e.eventType)).toEqual(["delivery.requested"]);
    expect(f.state.txKinds).toEqual(["shop"]);
  });
  it("an order without cash on delivery has no cash due; the system opens in a job transaction", async () => {
    const { f, s } = svc();
    const r = await s.open(system, SHOP, ORDER_PREPAID, courier());
    expect(r.delivery).toMatchObject({
      codAmountMinor: null,
      method: "courier",
      courierKey: "tcs",
    });
    expect(f.state.txKinds).toEqual(["job"]);
  });
  it("refuses an order that is not confirmed, an unknown order, a second active delivery and a bad body", async () => {
    const { s } = svc();
    expect(await code(s.open(merchant, SHOP, ORDER_DRAFT, own()))).toBe("order_not_ready");
    expect(await code(s.open(merchant, SHOP, "00000000-0000-4000-8000-00000000ffff", own()))).toBe(
      "order_not_found",
    );
    expect(await code(s.open(merchant, SHOP, "not-a-uuid", own()))).toBe("order_not_found");
    await s.open(merchant, SHOP, ORDER, own());
    expect(await code(s.open(merchant, SHOP, ORDER, own({ idempotencyKey: "del-key-0002" })))).toBe(
      "delivery_active_exists",
    );
    expect(await status(s.open(merchant, SHOP, ORDER_PREPAID, own({ courierKey: "tcs" })))).toBe(
      422,
    );
    expect(await status(s.open(merchant, SHOP, ORDER_PREPAID, courier({ courierKey: null })))).toBe(
      422,
    );
  });
  it("a status, a person, a currency, a cash amount or an order in the body is refused: only the backend sets them", async () => {
    const { s } = svc();
    for (const extra of [
      { status: "delivered" },
      { requestedBy: MERCHANT },
      { currency: "USD" },
      { codAmountMinor: 1 },
      { orderId: ORDER },
      { assigneeUserId: RIDER },
    ]) {
      expect(await status(s.open(merchant, SHOP, ORDER, own(extra)))).toBe(422);
    }
  });
  it("a repeated key answers with the delivery that exists; the same key for another order is a 409; an unknown courier is refused", async () => {
    const { f, s } = svc();
    const a = await s.open(merchant, SHOP, ORDER, own());
    const b = await s.open(merchant, SHOP, ORDER, own());
    expect(b).toMatchObject({ created: false, delivery: { id: a.delivery.id } });
    expect(f.state.deliveries.size).toBe(1);
    expect(f.state.audits).toHaveLength(1);
    expect(await code(s.open(merchant, SHOP, ORDER_PREPAID, own()))).toBe("idempotency_conflict");
    const u = svc({ courierKnown: false });
    expect(await code(u.s.open(merchant, SHOP, ORDER, courier()))).toBe("courier_unknown");
  });
});

describe("the own rider path", () => {
  it("assign, pick up, on the way, record cash, deliver, settle: each step one event and one audit row", async () => {
    const { f, s } = svc();
    const t = await inTransit(s);
    expect(t).toMatchObject({ status: "in_transit", assigneeUserId: RIDER });
    const cash = await s.recordCash(RIDER, SHOP, t.id, {
      expectedVersion: t.version,
      collectedMinor: 5000,
    });
    expect(cash.cash).toEqual({
      dueMinor: 5000,
      collectedMinor: 5000,
      matches: true,
      shortMinor: 0,
      overMinor: 0,
    });
    const d = await s.deliver(RIDER, SHOP, t.id, v(cash.delivery.version));
    expect(d.status).toBe("delivered");
    const settled = await s.settle(MERCHANT, SHOP, t.id, v(d.version));
    expect(settled.codSettledAt).not.toBeNull();
    expect(f.state.events.map((e) => e.eventType)).toEqual([
      "delivery.requested",
      "delivery.status_changed",
      "delivery.status_changed",
      "delivery.status_changed",
      "delivery.status_changed",
      "delivery.delivered",
      "delivery.cod_settled",
    ]);
    expect(f.state.audits).toEqual([
      "delivery.open",
      "delivery.assign",
      "delivery.pick_up",
      "delivery.start_transit",
      "delivery.record_cash",
      "delivery.deliver",
      "delivery.settle",
    ]);
    expect(f.state.events.at(-1)?.payload).toEqual({
      delivery_id: t.id,
      order_id: ORDER,
      cod_due_minor: 5000,
      cod_collected_minor: 5000,
    });
  });
  it("only a merchant assigns, and only to an active rider", async () => {
    const { f, s } = svc();
    const d = (await s.open(merchant, SHOP, ORDER, own())).delivery;
    expect(
      await code(s.assign(RIDER, SHOP, d.id, { expectedVersion: 1, assigneeUserId: RIDER })),
    ).toBe("invalid_transition");
    f.state.riders.delete(RIDER2);
    expect(
      await code(s.assign(MERCHANT, SHOP, d.id, { expectedVersion: 1, assigneeUserId: RIDER2 })),
    ).toBe("guard_failed");
    expect(
      await code(s.assign(STAFF, SHOP, d.id, { expectedVersion: 1, assigneeUserId: RIDER })),
    ).toBe("forbidden");
    expect(
      await code(
        s.assign("99999999-9999-4999-8999-999999999999", SHOP, d.id, {
          expectedVersion: 1,
          assigneeUserId: RIDER,
        }),
      ),
    ).toBe("forbidden");
  });
  it("a rider moves only his own delivery; the merchant moves any", async () => {
    const { s } = svc();
    const d = (await s.open(merchant, SHOP, ORDER, own())).delivery;
    const a = await s.assign(MERCHANT, SHOP, d.id, { expectedVersion: 1, assigneeUserId: RIDER });
    expect(await code(s.pickUp(RIDER2, SHOP, d.id, v(a.version)))).toBe("guard_failed");
    expect((await s.pickUp(MERCHANT, SHOP, d.id, v(a.version))).status).toBe("picked_up");
  });
  it("cash first: with cash due, delivered is refused until the cash is recorded", async () => {
    const { s } = svc();
    const t = await inTransit(s);
    expect(await code(s.deliver(RIDER, SHOP, t.id, v(t.version)))).toBe("guard_failed");
    const c = await s.recordCash(RIDER, SHOP, t.id, {
      expectedVersion: t.version,
      collectedMinor: 5000,
    });
    expect((await s.deliver(RIDER, SHOP, t.id, v(c.delivery.version))).status).toBe("delivered");
  });
  it("a delivery without cash due is delivered without cash, and cash cannot be recorded for it", async () => {
    const { s } = svc();
    const t = await inTransit(s, ORDER_PREPAID);
    expect(
      await code(
        s.recordCash(RIDER, SHOP, t.id, { expectedVersion: t.version, collectedMinor: 10 }),
      ),
    ).toBe("no_cod_due");
    expect((await s.deliver(RIDER, SHOP, t.id, v(t.version))).status).toBe("delivered");
  });
  it("a shortage or an excess is recorded with its size, not refused; cash is recorded once and only on the way", async () => {
    const { s } = svc();
    const d = (await s.open(merchant, SHOP, ORDER, own())).delivery;
    expect(
      await code(s.recordCash(MERCHANT, SHOP, d.id, { expectedVersion: 1, collectedMinor: 5000 })),
    ).toBe("cash_not_recordable");
    const x = svc();
    const tt = await inTransit(x.s);
    const short = await x.s.recordCash(RIDER, SHOP, tt.id, {
      expectedVersion: tt.version,
      collectedMinor: 4000,
    });
    expect(short.cash).toMatchObject({ matches: false, shortMinor: 1000, overMinor: 0 });
    expect(
      await code(
        x.s.recordCash(RIDER, SHOP, tt.id, {
          expectedVersion: short.delivery.version,
          collectedMinor: 5000,
        }),
      ),
    ).toBe("cash_already_recorded");
    const y = svc();
    const t3 = await inTransit(y.s);
    expect(
      (
        await y.s.recordCash(MERCHANT, SHOP, t3.id, {
          expectedVersion: t3.version,
          collectedMinor: 6000,
        })
      ).cash,
    ).toMatchObject({ overMinor: 1000 });
    expect(
      await status(
        y.s.recordCash(MERCHANT, SHOP, t3.id, { expectedVersion: 99, collectedMinor: -1 }),
      ),
    ).toBe(422);
  });
  it("a rider records cash only for his own delivery", async () => {
    const { s } = svc();
    const t = await inTransit(s);
    expect(
      await code(
        s.recordCash(RIDER2, SHOP, t.id, { expectedVersion: t.version, collectedMinor: 5000 }),
      ),
    ).toBe("forbidden");
    expect(
      await code(
        s.recordCash(STAFF, SHOP, t.id, { expectedVersion: t.version, collectedMinor: 5000 }),
      ),
    ).toBe("forbidden");
  });
  it("a failure needs a reason code and counts an attempt; the goods come back by the merchant", async () => {
    const { s } = svc();
    const t = await inTransit(s);
    expect(await status(s.fail(RIDER, SHOP, t.id, { expectedVersion: t.version }))).toBe(422);
    expect(
      await status(
        s.fail(RIDER, SHOP, t.id, { expectedVersion: t.version, reasonCode: "because" }),
      ),
    ).toBe(422);
    const f = await s.fail(RIDER, SHOP, t.id, {
      expectedVersion: t.version,
      reasonCode: "customer_not_home",
    });
    expect(f).toMatchObject({
      status: "failed",
      failureReasonCode: "customer_not_home",
      attempts: 1,
    });
    expect(await code(s.returnBack(RIDER, SHOP, t.id, v(f.version)))).toBe("invalid_transition");
    expect((await s.returnBack(MERCHANT, SHOP, t.id, v(f.version))).status).toBe("returned");
  });
  it("cancel needs a reason and works only before the goods leave", async () => {
    const { s } = svc();
    const d = (await s.open(merchant, SHOP, ORDER, own())).delivery;
    expect(await status(s.cancel(MERCHANT, SHOP, d.id, { expectedVersion: 1, reason: "  " }))).toBe(
      422,
    );
    const c = await s.cancel(MERCHANT, SHOP, d.id, {
      expectedVersion: 1,
      reason: "customer changed the address",
    });
    expect(c).toMatchObject({ status: "cancelled", statusReason: "customer changed the address" });
    const x = svc();
    const t = await inTransit(x.s);
    expect(
      await code(x.s.cancel(MERCHANT, SHOP, t.id, { expectedVersion: t.version, reason: "x" })),
    ).toBe("invalid_transition");
  });
  it("a finished delivery does not move; an old version is a 409", async () => {
    const { s } = svc();
    const d = (await s.open(merchant, SHOP, ORDER, own())).delivery;
    expect(
      await code(s.assign(MERCHANT, SHOP, d.id, { expectedVersion: 7, assigneeUserId: RIDER })),
    ).toBe("version_conflict");
    const c = await s.cancel(MERCHANT, SHOP, d.id, { expectedVersion: 1, reason: "x" });
    expect(await code(s.pickUp(MERCHANT, SHOP, d.id, v(c.version)))).toBe("invalid_transition");
  });
});

describe("settle", () => {
  it("is the merchant's, once, for a delivered delivery with cash recorded", async () => {
    const { s } = svc();
    const t = await inTransit(s);
    const c = await s.recordCash(RIDER, SHOP, t.id, {
      expectedVersion: t.version,
      collectedMinor: 5000,
    });
    expect(await code(s.settle(MERCHANT, SHOP, t.id, v(c.delivery.version)))).toBe("cash_rule");
    const d = await s.deliver(RIDER, SHOP, t.id, v(c.delivery.version));
    expect(await code(s.settle(RIDER, SHOP, t.id, v(d.version)))).toBe("forbidden");
    const done = await s.settle(MERCHANT, SHOP, t.id, v(d.version));
    expect(await code(s.settle(MERCHANT, SHOP, t.id, v(done.version)))).toBe("cash_rule");
  });
  it("writes the event the payment side listens for, once, and changes no order or payment itself", async () => {
    const { f, s } = svc();
    const t = await inTransit(s);
    const c = await s.recordCash(RIDER, SHOP, t.id, {
      expectedVersion: t.version,
      collectedMinor: 5000,
    });
    const d = await s.deliver(RIDER, SHOP, t.id, v(c.delivery.version));
    await s.settle(MERCHANT, SHOP, t.id, v(d.version));
    expect(f.state.events.filter((e) => e.eventType === "delivery.cod_settled")).toHaveLength(1);
  });
});

describe("courier report", () => {
  it("moves a courier delivery from the courier's report, with the cash in the same move for a delivered one", async () => {
    const { f, s } = svc();
    const d = (await s.open(system, SHOP, ORDER, courier())).delivery;
    expect((await s.courierReport(SHOP, d.id, { to: "picked_up" })).applied).toBe(true);
    expect(await code(s.courierReport(SHOP, d.id, { to: "delivered" }))).toBe("guard_failed");
    const r = await s.courierReport(SHOP, d.id, { to: "delivered", collectedMinor: 5000 });
    expect(r).toMatchObject({
      applied: true,
      delivery: { status: "delivered", codCollectedMinor: 5000 },
    });
    expect(f.state.events.map((e) => e.eventType)).toContain("delivery.delivered");
    expect(f.state.txKinds.slice(1)).toEqual(["job", "job", "job"]);
  });
  it("a late or repeated report changes nothing; a failure without a reason is `other`", async () => {
    const { s } = svc();
    const d = (await s.open(system, SHOP, ORDER_PREPAID, courier())).delivery;
    await s.courierReport(SHOP, d.id, { to: "in_transit" });
    expect(await s.courierReport(SHOP, d.id, { to: "in_transit" })).toMatchObject({
      applied: false,
    });
    expect(await s.courierReport(SHOP, d.id, { to: "picked_up" })).toMatchObject({
      applied: false,
      delivery: { status: "in_transit" },
    });
    const f = await s.courierReport(SHOP, d.id, { to: "failed" });
    expect(f.delivery).toMatchObject({ status: "failed", failureReasonCode: "other", attempts: 1 });
  });
  it("is refused for an own rider delivery and for a bad body", async () => {
    const { s } = svc();
    const d = (await s.open(merchant, SHOP, ORDER, own())).delivery;
    expect(await code(s.courierReport(SHOP, d.id, { to: "picked_up" }))).toBe(
      "not_a_courier_delivery",
    );
    expect(await status(s.courierReport(SHOP, d.id, { to: "cancelled" }))).toBe(422);
    expect(await status(s.courierReport(SHOP, d.id, { to: "delivered", version: 3 }))).toBe(422);
  });
});

describe("reads and errors", () => {
  it("gets, lists and lists for an order; a bad id is a 404", async () => {
    const { s } = svc();
    const d = (await s.open(merchant, SHOP, ORDER, own())).delivery;
    expect((await s.get(MERCHANT, SHOP, d.id)).id).toBe(d.id);
    expect(await s.list(MERCHANT, SHOP, { status: "requested" })).toHaveLength(1);
    expect(await s.list(MERCHANT, SHOP, { status: "delivered" })).toHaveLength(0);
    expect(await s.listForOrder(MERCHANT, SHOP, ORDER)).toHaveLength(1);
    expect(await code(s.get(MERCHANT, SHOP, "nope"))).toBe("delivery_not_found");
    expect(await status(s.list(MERCHANT, SHOP, { limit: 1000 }))).toBe(422);
  });
  it("database refusals become clear answers", () => {
    const m = (c: string) => mapDeliveryDbError({ code: c }) as HttpError;
    expect(m("CD128")).toMatchObject({ status: 409, code: "version_conflict" });
    expect(m("CD129").code).toBe("invalid_transition");
    expect(m("CD130").status).toBe(403);
    expect(m("CD131").status).toBe(422);
    expect(m("CD132").code).toBe("cash_rule");
    expect(m("CD133").code).toBe("reason_required");
    expect(m("23505").code).toBe("delivery_conflict");
    const other = new Error("x");
    expect(mapDeliveryDbError(other)).toBe(other);
  });
});
