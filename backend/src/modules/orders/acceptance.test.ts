import { describe, expect, it } from "vitest";
import { createOrderAcceptanceService, ORDER_HOLD_HOURS } from "./acceptance.js";
import { SHOP, USER, V1, V2, makeFake, seedOrder, variant } from "./fake-repo.test-support.js";
import { StockShortError } from "../inventory/stock.js";
import type { StockOps } from "../inventory/stock.js";
import type { Outbox, OutboxEventInput } from "../../jobs/outbox.js";
import { HttpError } from "../../problem.js";

// Phase 101: acceptance, approval and cancellation with in-memory fakes. Stock rules and the trigger are tested in their own suites.
const NOW = new Date("2026-12-06T10:00:00Z");
type Reserve = {
  orderId: string;
  lines: { variantId: string; quantity: number }[];
  expiresAt: Date | null;
  actor: { source: string; userId?: string };
};

function build(f = makeFake(), over: { reserveError?: Error } = {}) {
  const log: string[] = [];
  const reserved: Reserve[] = [];
  const released: {
    orderId: string;
    reason: string;
    actor: { source: string; userId?: string };
  }[] = [];
  const events: OutboxEventInput[] = [];
  const stock = {
    reserve: async (_q: unknown, _s: string, i: Reserve) => {
      log.push("reserve");
      if (over.reserveError) throw over.reserveError;
      reserved.push(i);
      return [];
    },
    release: async (
      _q: unknown,
      _s: string,
      i: { orderId: string; reason: string; actor: { source: string; userId?: string } },
    ) => {
      log.push("release");
      released.push(i);
      return [];
    },
  } as unknown as StockOps;
  const outbox = {
    enqueue: async (_q: unknown, e: OutboxEventInput) => {
      log.push("outbox");
      events.push(e);
      return { id: "e1", created: true };
    },
  } as unknown as Outbox;
  // The status change must come BEFORE the event, and the stock hold before the status change.
  const origTransition = f.repo.transition;
  f.repo.transition = async (q, s, id, t) => {
    log.push("transition");
    return origTransition(q, s, id, t);
  };
  const svc = createOrderAcceptanceService({
    tx: f.tx,
    repo: f.repo,
    stock,
    outbox,
    now: () => NOW,
  });
  return { svc, f, log, reserved, released, events };
}
const status = async (p: Promise<unknown>): Promise<number | string> => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof HttpError ? e.status : "other";
  }
};
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof HttpError ? e.code : "other";
  }
};

describe("confirm (the customer says yes)", () => {
  it("auto mode within the limit: stock is held for 24 hours, then the status, then the event and the audit row; one transaction", async () => {
    const t = build();
    const o = seedOrder(t.f.state, "awaiting_confirmation");
    const r = await t.svc.confirm(SHOP, o.id, { expectedVersion: 3 });
    expect(r).toMatchObject({ heldLines: 2, order: { status: "accepted", version: 4 } });
    expect(t.log).toEqual(["reserve", "transition", "outbox"]);
    expect(t.reserved[0]).toMatchObject({
      orderId: o.id,
      lines: [
        { variantId: V1, quantity: 2 },
        { variantId: V2, quantity: 3 },
      ],
      actor: { source: "system" },
    });
    expect(t.reserved[0]!.expiresAt!.getTime() - NOW.getTime()).toBe(ORDER_HOLD_HOURS * 3_600_000);
    expect(t.events[0]).toMatchObject({
      shopId: SHOP,
      eventType: "order.accepted",
      idempotencyKey: `order.accepted:${o.id}`,
      aggregateType: "order",
      aggregateId: o.id,
      threadKey: `order:${o.id}`,
      payload: { order_id: o.id, status: "accepted", total_minor: 5300, held_lines: 2 },
    });
    expect(t.f.state.audits.map((a) => a.action)).toEqual(["order.accepted"]);
  });
  it("over the limit, or approval mode: goes to the merchant and holds NO stock", async () => {
    for (const settings of [
      { currency: "PKR", orderMode: "automatic", autoLimitMinor: 5299 },
      { currency: "PKR", orderMode: "approval", autoLimitMinor: null },
      { currency: "PKR", orderMode: "automatic", autoLimitMinor: null },
    ]) {
      const t = build(makeFake({ settings }));
      const o = seedOrder(t.f.state, "awaiting_confirmation");
      const r = await t.svc.confirm(SHOP, o.id, { expectedVersion: 3 });
      expect(r).toMatchObject({ heldLines: 0, order: { status: "awaiting_approval" } });
      expect(t.log).toEqual(["transition", "outbox"]);
      expect(t.events[0]!.eventType).toBe("order.awaiting_approval");
    }
  });
  it("a price that changed since the customer saw it: 409 price_changed, nothing held, nothing written", async () => {
    const t = build();
    const o = seedOrder(t.f.state, "awaiting_confirmation");
    t.f.state.variants.set(V1, variant(V1, 2600));
    expect(await code(t.svc.confirm(SHOP, o.id, { expectedVersion: 3 }))).toBe("price_changed");
    expect(t.log).toEqual([]);
    expect(t.f.state.orders.get(o.id)?.status).toBe("awaiting_confirmation");
  });
  it("an item no longer sold is a 409 with the variant named", async () => {
    const t = build();
    const o = seedOrder(t.f.state, "awaiting_confirmation");
    t.f.state.variants.set(V2, variant(V2, 100, { sellable: false }));
    await expect(t.svc.confirm(SHOP, o.id, { expectedVersion: 3 })).rejects.toMatchObject({
      status: 409,
      code: "not_sellable",
      errors: [{ path: V2, message: "not_sellable" }],
    });
  });
  it("not enough stock: 409 out_of_stock with every short line, and no status change, no event", async () => {
    const t = build(makeFake(), {
      reserveError: new StockShortError([{ variant_id: V1, requested: 2, available: 1 }]),
    });
    const o = seedOrder(t.f.state, "awaiting_confirmation");
    await expect(t.svc.confirm(SHOP, o.id, { expectedVersion: 3 })).rejects.toMatchObject({
      status: 409,
      code: "out_of_stock",
      errors: [{ path: V1, message: "requested 2, available 1" }],
    });
    expect(t.log).toEqual(["reserve"]);
    expect(t.events).toHaveLength(0);
  });
  it("only an order that waits for the customer; a wrong version; an unknown or odd id; bad input", async () => {
    const t = build();
    for (const st of [
      "draft",
      "awaiting_approval",
      "accepted",
      "confirmed",
      "completed",
      "cancelled",
    ]) {
      const o = seedOrder(t.f.state, st);
      expect(await code(t.svc.confirm(SHOP, o.id, { expectedVersion: 3 })), st).toBe(
        "invalid_transition",
      );
    }
    const ok = seedOrder(t.f.state, "awaiting_confirmation");
    expect(await code(t.svc.confirm(SHOP, ok.id, { expectedVersion: 2 }))).toBe("version_conflict");
    expect(
      await status(
        t.svc.confirm(SHOP, "00000000-0000-4000-8000-0000000000ff", { expectedVersion: 1 }),
      ),
    ).toBe(404);
    expect(await status(t.svc.confirm(SHOP, "../x", { expectedVersion: 1 }))).toBe(404);
    for (const b of [{}, { expectedVersion: 0 }, { expectedVersion: 3, status: "accepted" }, null])
      expect(await status(t.svc.confirm(SHOP, ok.id, b))).toBe(422);
    expect(t.log).toEqual([]);
  });
  it("a second confirmation of the same order does nothing more (the status moved on)", async () => {
    const t = build();
    const o = seedOrder(t.f.state, "awaiting_confirmation");
    await t.svc.confirm(SHOP, o.id, { expectedVersion: 3 });
    expect(await status(t.svc.confirm(SHOP, o.id, { expectedVersion: 3 }))).toBe(409);
    expect(t.reserved).toHaveLength(1);
    expect(t.events).toHaveLength(1);
  });
});

describe("approve (the merchant)", () => {
  it("holds the stock as that person, accepts, writes the event and the audit row", async () => {
    const t = build();
    const o = seedOrder(t.f.state, "awaiting_approval");
    const r = await t.svc.approve(USER, SHOP, o.id, { expectedVersion: 3 });
    expect(r).toMatchObject({ heldLines: 2, order: { status: "accepted" } });
    expect(t.reserved[0]!.actor).toEqual({ source: "user", userId: USER });
    expect(t.log).toEqual(["reserve", "transition", "outbox"]);
  });
  it("only an order that waits for approval; a changed price stops it", async () => {
    const t = build();
    for (const st of ["draft", "awaiting_confirmation", "accepted", "cancelled"])
      expect(
        await code(t.svc.approve(USER, SHOP, seedOrder(t.f.state, st).id, { expectedVersion: 3 })),
        st,
      ).toBe("invalid_transition");
    const o = seedOrder(t.f.state, "awaiting_approval");
    t.f.state.variants.set(V2, variant(V2, 150));
    expect(await code(t.svc.approve(USER, SHOP, o.id, { expectedVersion: 3 }))).toBe(
      "price_changed",
    );
    expect(t.reserved).toHaveLength(0);
  });
});

describe("cancel", () => {
  it("needs a reason, and says which state it cannot leave", async () => {
    const t = build();
    const o = seedOrder(t.f.state, "accepted");
    for (const b of [
      { expectedVersion: 3 },
      { expectedVersion: 3, reason: "  " },
      { expectedVersion: 3, reason: "x".repeat(501) },
    ])
      expect(await status(t.svc.cancel({ kind: "merchant", userId: USER }, SHOP, o.id, b))).toBe(
        422,
      );
    for (const st of ["completed", "cancelled"])
      expect(
        await code(
          t.svc.cancel({ kind: "merchant", userId: USER }, SHOP, seedOrder(t.f.state, st).id, {
            expectedVersion: 3,
            reason: "x",
          }),
        ),
        st,
      ).toBe("invalid_transition");
  });
  it("an accepted, confirmed or fulfilling order gives its stock back, then is cancelled with the reason, an event and an audit row", async () => {
    for (const st of ["accepted", "confirmed"]) {
      const t = build();
      const o = seedOrder(t.f.state, st);
      const r = await t.svc.cancel({ kind: "merchant", userId: USER }, SHOP, o.id, {
        expectedVersion: 3,
        reason: "customer asked",
      });
      expect(r.order.status).toBe("cancelled");
      expect(t.log).toEqual(["release", "transition", "outbox"]);
      expect(t.released[0]).toMatchObject({
        orderId: o.id,
        actor: { source: "user", userId: USER },
      });
      expect(t.f.state.calls).toContain("transition:" + st + ">cancelled:customer asked");
      expect(t.events[0]!.eventType).toBe("order.cancelled");
    }
    const f = build();
    const fo = seedOrder(f.f.state, "fulfilling");
    expect(
      await code(
        f.svc.cancel({ kind: "customer" }, SHOP, fo.id, { expectedVersion: 3, reason: "x" }),
      ),
    ).toBe("invalid_transition");
    expect(
      (
        await f.svc.cancel({ kind: "merchant", userId: USER }, SHOP, fo.id, {
          expectedVersion: 3,
          reason: "delivery failed",
        })
      ).order.status,
    ).toBe("cancelled");
    expect(f.released).toHaveLength(1);
  });
  it("an order that holds no stock yet (waiting for the customer or the merchant, or a draft) is cancelled without touching stock", async () => {
    for (const [st, by] of [
      ["draft", { kind: "customer" }],
      ["awaiting_confirmation", { kind: "customer" }],
      ["awaiting_approval", { kind: "merchant", userId: USER }],
    ] as const) {
      const t = build();
      const o = seedOrder(t.f.state, st);
      const r = await t.svc.cancel(by, SHOP, o.id, { expectedVersion: 3, reason: "declined" });
      expect(r.order.status).toBe("cancelled");
      expect(t.log).toEqual(["transition", "outbox"]);
    }
  });
  it("the actor rules of the state machine apply: a customer cannot reject at the approval step", async () => {
    const t = build();
    const o = seedOrder(t.f.state, "awaiting_approval");
    expect(
      await code(
        t.svc.cancel({ kind: "customer" }, SHOP, o.id, { expectedVersion: 3, reason: "x" }),
      ),
    ).toBe("invalid_transition");
    expect(t.log).toEqual([]);
  });
  it("a wrong version changes nothing", async () => {
    const t = build();
    const o = seedOrder(t.f.state, "accepted");
    expect(
      await code(
        t.svc.cancel({ kind: "merchant", userId: USER }, SHOP, o.id, {
          expectedVersion: 9,
          reason: "x",
        }),
      ),
    ).toBe("version_conflict");
    expect(t.log).toEqual([]);
  });
});
