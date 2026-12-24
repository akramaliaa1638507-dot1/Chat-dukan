import { describe, expect, it } from "vitest";
import {
  ITEM1,
  ITEM2,
  NOW,
  ORDER,
  ORDER_OPEN,
  SHOP,
  USER,
  makeFake,
} from "./fake-repo.test-support.js";
import { RETURN_ITEM_DEADLINE_DAYS, createReturnsService, mapReturnDbError } from "./service.js";
import type { ReturnActorRef } from "./service.js";
import { HttpError } from "../../problem.js";

// Phase 113: the return service with an in-memory repo. The SQL and the triggers are tested in supabase/tests/refunds.sql.
const svc = (f = makeFake()) => ({
  f,
  s: createReturnsService({ tx: f.tx, repo: f.repo, now: () => NOW }),
});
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
const body = (over: Record<string, unknown> = {}) => ({
  reasonCode: "item_damaged",
  idempotencyKey: "ret-key-0001",
  items: [{ orderItemId: ITEM1, quantity: 1 }],
  ...over,
});
const merchant: ReturnActorRef = { kind: "merchant", userId: USER };
const ai: ReturnActorRef = {
  kind: "ai",
  agentId: "22222222-2222-4222-8222-222222222222",
  runId: "33333333-3333-4333-8333-333333333333",
};
const system: ReturnActorRef = { kind: "system" };

describe("open", () => {
  it("opens a request for a completed order inside the window, with its lines, and writes one audit row", async () => {
    const { f, s } = svc();
    const r = await s.open(merchant, SHOP, ORDER, body());
    expect(r.created).toBe(true);
    expect(r.return).toMatchObject({
      orderId: ORDER,
      status: "requested",
      requestedBy: "merchant",
      reasonCode: "item_damaged",
      version: 1,
      outcome: null,
    });
    expect(r.return.items).toEqual([{ orderItemId: ITEM1, quantity: 1 }]);
    expect(f.state.audits).toEqual(["return.open"]);
    expect(f.state.txKinds).toEqual(["shop"]);
  });
  it("the AI opens in an agent transaction and the system in a job transaction, each as itself", async () => {
    const a = svc();
    expect((await a.s.open(ai, SHOP, ORDER, body())).return.requestedBy).toBe("ai");
    expect(a.f.state.txKinds).toEqual(["agent"]);
    const b = svc();
    expect((await b.s.open(system, SHOP, ORDER, body())).return.requestedBy).toBe("system");
    expect(b.f.state.txKinds).toEqual(["job"]);
  });
  it("a status, a person, an order or a time in the request is refused", async () => {
    const { s } = svc();
    for (const extra of [
      { status: "approved" },
      { requestedBy: "merchant" },
      { orderId: ORDER },
      { decidedAt: "2026-01-01T00:00:00Z" },
      { outcome: "no_remedy" },
    ]) {
      expect(await status(s.open(merchant, SHOP, ORDER, body(extra)))).toBe(422);
    }
  });
  it("needs at least one line, each line once, a whole positive quantity and a reason code", async () => {
    const { s } = svc();
    expect(await code(s.open(merchant, SHOP, ORDER, body({ items: [] })))).toBe("validation_error");
    expect(
      await code(
        s.open(
          merchant,
          SHOP,
          ORDER,
          body({
            items: [
              { orderItemId: ITEM1, quantity: 1 },
              { orderItemId: ITEM1, quantity: 1 },
            ],
          }),
        ),
      ),
    ).toBe("validation_error");
    expect(
      await code(
        s.open(merchant, SHOP, ORDER, body({ items: [{ orderItemId: ITEM1, quantity: 0 }] })),
      ),
    ).toBe("validation_error");
    expect(
      await code(
        s.open(merchant, SHOP, ORDER, body({ items: [{ orderItemId: ITEM1, quantity: 1.5 }] })),
      ),
    ).toBe("validation_error");
    expect(await code(s.open(merchant, SHOP, ORDER, body({ reasonCode: "because" })))).toBe(
      "validation_error",
    );
  });
  it("only a completed order can have a return; a bad or unknown order is not found", async () => {
    const { s } = svc();
    expect(await code(s.open(merchant, SHOP, ORDER_OPEN, body()))).toBe("order_not_completed");
    expect(await code(s.open(merchant, SHOP, "00000000-0000-4000-8000-00000000ffff", body()))).toBe(
      "order_not_found",
    );
    expect(await code(s.open(merchant, SHOP, "nope", body()))).toBe("order_not_found");
  });
  it("the window: open on the last day, closed a moment after, closed for an order with no completion time, off at 0 days, 7 days when the shop has no settings", async () => {
    expect(
      (await svc(makeFake({ completedDaysAgo: 7 })).s.open(merchant, SHOP, ORDER, body())).created,
    ).toBe(true);
    expect(
      await code(svc(makeFake({ completedDaysAgo: 8 })).s.open(merchant, SHOP, ORDER, body())),
    ).toBe("return_window_closed");
    expect(
      await code(svc(makeFake({ completedDaysAgo: null })).s.open(merchant, SHOP, ORDER, body())),
    ).toBe("return_window_closed");
    expect(await code(svc(makeFake({ windowDays: 0 })).s.open(merchant, SHOP, ORDER, body()))).toBe(
      "returns_off",
    );
    expect(
      (
        await svc(makeFake({ windowDays: 30, completedDaysAgo: 20 })).s.open(
          merchant,
          SHOP,
          ORDER,
          body(),
        )
      ).created,
    ).toBe(true);
    expect(
      (
        await svc(makeFake({ windowDays: null, completedDaysAgo: 5 })).s.open(
          merchant,
          SHOP,
          ORDER,
          body(),
        )
      ).created,
    ).toBe(true);
    expect(
      await code(
        svc(makeFake({ windowDays: null, completedDaysAgo: 9 })).s.open(
          merchant,
          SHOP,
          ORDER,
          body(),
        ),
      ),
    ).toBe("return_window_closed");
  });
  it("lines must belong to the order, and no line comes back more often than it was ordered, across all returns", async () => {
    const { s } = svc();
    expect(
      await code(
        s.open(
          merchant,
          SHOP,
          ORDER,
          body({ items: [{ orderItemId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeee99", quantity: 1 }] }),
        ),
      ),
    ).toBe("return_items_invalid");
    expect(
      await code(
        s.open(merchant, SHOP, ORDER, body({ items: [{ orderItemId: ITEM1, quantity: 4 }] })),
      ),
    ).toBe("return_items_invalid");
    const a = await s.open(
      merchant,
      SHOP,
      ORDER,
      body({ items: [{ orderItemId: ITEM1, quantity: 2 }] }),
    );
    await s.reject(USER, SHOP, a.return.id, { expectedVersion: 1, reason: "no" });
    // a rejected return claims nothing: 3 of 3 may still come back
    const b = await s.open(
      merchant,
      SHOP,
      ORDER,
      body({ idempotencyKey: "ret-key-0002", items: [{ orderItemId: ITEM1, quantity: 2 }] }),
    );
    await s.approve(USER, SHOP, b.return.id, { expectedVersion: 1 });
    await s.receive(USER, SHOP, b.return.id, { expectedVersion: 2 });
    await s.close(merchant, SHOP, b.return.id, { expectedVersion: 3, outcome: "no_remedy" });
    // 2 of 3 are claimed by the closed return: 2 more do not fit, 1 does
    expect(
      await code(
        s.open(
          merchant,
          SHOP,
          ORDER,
          body({ idempotencyKey: "ret-key-0003", items: [{ orderItemId: ITEM1, quantity: 2 }] }),
        ),
      ),
    ).toBe("return_items_invalid");
    expect(
      (
        await s.open(
          merchant,
          SHOP,
          ORDER,
          body({ idempotencyKey: "ret-key-0004", items: [{ orderItemId: ITEM1, quantity: 1 }] }),
        )
      ).created,
    ).toBe(true);
  });
  it("one open return per order", async () => {
    const { s } = svc();
    await s.open(merchant, SHOP, ORDER, body());
    expect(
      await code(
        s.open(
          merchant,
          SHOP,
          ORDER,
          body({ idempotencyKey: "ret-key-0002", items: [{ orderItemId: ITEM2, quantity: 1 }] }),
        ),
      ),
    ).toBe("return_exists");
  });
  it("a repeated key answers with the return that exists; the same key for other lines is a 409", async () => {
    const { f, s } = svc();
    const a = await s.open(merchant, SHOP, ORDER, body());
    const b = await s.open(merchant, SHOP, ORDER, body());
    expect(b).toMatchObject({ created: false, return: { id: a.return.id } });
    expect(f.state.returns.size).toBe(1);
    expect(f.state.audits).toHaveLength(1);
    expect(
      await code(
        s.open(merchant, SHOP, ORDER, body({ items: [{ orderItemId: ITEM1, quantity: 2 }] })),
      ),
    ).toBe("idempotency_conflict");
  });
});

describe("the moves", () => {
  it("approve, receive, close: each move is recorded with the time and one audit row", async () => {
    const { f, s } = svc();
    const a = await s.open(ai, SHOP, ORDER, body());
    const ap = await s.approve(USER, SHOP, a.return.id, { expectedVersion: 1 });
    expect(ap).toMatchObject({ status: "approved", version: 2 });
    expect(ap.decidedAt).not.toBeNull();
    const rc = await s.receive(USER, SHOP, a.return.id, { expectedVersion: 2 });
    expect(rc.receivedAt).not.toBeNull();
    const cl = await s.close(merchant, SHOP, a.return.id, {
      expectedVersion: 3,
      outcome: "refund_requested",
    });
    expect(cl).toMatchObject({ status: "closed", outcome: "refund_requested", version: 4 });
    expect(cl.closedAt).not.toBeNull();
    expect(cl.items).toHaveLength(1);
    expect(f.state.audits).toEqual([
      "return.open",
      "return.approve",
      "return.receive",
      "return.close",
    ]);
  });
  it("a rejection needs a reason and is final", async () => {
    const { s } = svc();
    const a = await s.open(merchant, SHOP, ORDER, body());
    for (const x of [{ expectedVersion: 1 }, { expectedVersion: 1, reason: "  " }])
      expect(await code(s.reject(USER, SHOP, a.return.id, x))).toBe("validation_error");
    expect(
      await s.reject(USER, SHOP, a.return.id, { expectedVersion: 1, reason: "out of policy" }),
    ).toMatchObject({ status: "rejected", statusReason: "out of policy" });
    expect(await code(s.approve(USER, SHOP, a.return.id, { expectedVersion: 2 }))).toBe(
      "invalid_transition",
    );
  });
  it("moves out of order are refused, with the allowed ones in the answer", async () => {
    const { s } = svc();
    const a = await s.open(merchant, SHOP, ORDER, body());
    expect(await code(s.receive(USER, SHOP, a.return.id, { expectedVersion: 1 }))).toBe(
      "invalid_transition",
    );
    expect(
      await code(
        s.close(merchant, SHOP, a.return.id, { expectedVersion: 1, outcome: "no_remedy" }),
      ),
    ).toBe("invalid_transition");
  });
  it("closing: a received return needs a real outcome, an approved one only item_never_sent, and the system may close only the second", async () => {
    const { s } = svc();
    const a = await s.open(merchant, SHOP, ORDER, body());
    await s.approve(USER, SHOP, a.return.id, { expectedVersion: 1 });
    expect(
      await code(
        s.close(merchant, SHOP, a.return.id, { expectedVersion: 2, outcome: "refund_requested" }),
      ),
    ).toBe("invalid_transition");
    await s.receive(USER, SHOP, a.return.id, { expectedVersion: 2 });
    expect(
      await code(
        s.close(merchant, SHOP, a.return.id, { expectedVersion: 3, outcome: "item_never_sent" }),
      ),
    ).toBe("invalid_transition");
    expect(
      await code(s.close(system, SHOP, a.return.id, { expectedVersion: 3, outcome: "no_remedy" })),
    ).toBe("invalid_transition");
    expect(
      await code(s.close(merchant, SHOP, a.return.id, { expectedVersion: 3, outcome: "refunded" })),
    ).toBe("validation_error");
    const b = svc();
    const x = await b.s.open(merchant, SHOP, ORDER, body());
    await b.s.approve(USER, SHOP, x.return.id, { expectedVersion: 1 });
    expect(
      (
        await b.s.close(system, SHOP, x.return.id, {
          expectedVersion: 2,
          outcome: "item_never_sent",
        })
      ).outcome,
    ).toBe("item_never_sent");
  });
  it("the AI is refused every move after the opening, with a runtime check of the rules", async () => {
    const { s } = svc();
    const a = await s.open(merchant, SHOP, ORDER, body());
    expect(
      await code(
        s.close(ai as never, SHOP, a.return.id, { expectedVersion: 1, outcome: "no_remedy" }),
      ),
    ).toBe("invalid_transition");
  });
  it("a stale version is a conflict; an unknown id is not found; an extra key is refused", async () => {
    const { s } = svc();
    const a = await s.open(merchant, SHOP, ORDER, body());
    expect(await code(s.approve(USER, SHOP, a.return.id, { expectedVersion: 5 }))).toBe(
      "version_conflict",
    );
    expect(
      await code(
        s.approve(USER, SHOP, "00000000-0000-4000-8000-00000000ffff", { expectedVersion: 1 }),
      ),
    ).toBe("return_not_found");
    expect(
      await code(s.approve(USER, SHOP, a.return.id, { expectedVersion: 1, status: "closed" })),
    ).toBe("validation_error");
  });
});

describe("closeStale", () => {
  it("closes approved returns whose item did not come in 30 days, and leaves the others", async () => {
    const f = makeFake();
    const { s } = svc(f);
    const a = await s.open(merchant, SHOP, ORDER, body());
    await s.approve(USER, SHOP, a.return.id, { expectedVersion: 1 });
    expect(await s.closeStale(SHOP)).toEqual({ closed: 0 });
    const r = f.state.returns.get(a.return.id)!;
    f.state.returns.set(r.id, {
      ...r,
      decidedAt: new Date(
        NOW.getTime() - (RETURN_ITEM_DEADLINE_DAYS + 1) * 86_400_000,
      ).toISOString(),
    });
    expect(await s.closeStale(SHOP)).toEqual({ closed: 1 });
    expect(f.state.returns.get(a.return.id)).toMatchObject({
      status: "closed",
      outcome: "item_never_sent",
    });
    expect(f.state.txKinds.at(-1)).toBe("job");
    expect(await s.closeStale(SHOP)).toEqual({ closed: 0 });
  });
});

describe("reading and database refusals", () => {
  it("reads one return and the returns of an order, with their lines", async () => {
    const { s } = svc();
    const a = await s.open(
      merchant,
      SHOP,
      ORDER,
      body({
        items: [
          { orderItemId: ITEM1, quantity: 1 },
          { orderItemId: ITEM2, quantity: 1 },
        ],
      }),
    );
    expect((await s.get(USER, SHOP, a.return.id)).items).toHaveLength(2);
    expect(await s.listForOrder(USER, SHOP, ORDER)).toHaveLength(1);
    expect(await code(s.get(USER, SHOP, "00000000-0000-4000-8000-00000000ffff"))).toBe(
      "return_not_found",
    );
    expect(await code(s.listForOrder(USER, SHOP, "x"))).toBe("order_not_found");
  });
  it("maps the codes of migration 47", () => {
    const e = (c: string) => mapReturnDbError({ code: c }) as HttpError;
    expect([e("CD118").status, e("CD120").status, e("42501").status]).toEqual([403, 403, 403]);
    expect(e("CD119").code).toBe("invalid_transition");
    expect(e("CD116").code).toBe("invalid_transition");
    expect(e("CD117").code).toBe("version_conflict");
    expect(e("CD121").code).toBe("reason_required");
    expect(e("CD122").code).toBe("return_items_invalid");
    expect(e("CD113").code).toBe("return_not_allowed");
    expect(e("CD115").code).toBe("return_frozen");
    expect(e("23505").code).toBe("return_conflict");
    const other = new Error("boom");
    expect(mapReturnDbError(other)).toBe(other);
  });
});
