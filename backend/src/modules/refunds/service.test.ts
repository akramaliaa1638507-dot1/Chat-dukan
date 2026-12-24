import { describe, expect, it } from "vitest";
import {
  NOW,
  ORDER,
  PAY,
  PAY_LINK,
  PAY_UNPAID,
  SHOP,
  USER,
  makeFake,
} from "./fake-repo.test-support.js";
import { createRefundsService, mapRefundDbError } from "./service.js";
import type { RefundActorRef } from "./service.js";
import { HttpError } from "../../problem.js";

// Phase 112: the refund service with an in-memory repo. The SQL and the triggers are tested in supabase/tests/refunds.sql.
const svc = (
  f = makeFake(),
  extra: { providerCanRefund?: (k: string | null) => boolean } = {},
) => ({ f, s: createRefundsService({ tx: f.tx, repo: f.repo, now: () => NOW, ...extra }) });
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
  amountMinor: 1000,
  reasonCode: "item_damaged",
  idempotencyKey: "ref-key-0001",
  ...over,
});
const merchant: RefundActorRef = { kind: "merchant", userId: USER };
const ai: RefundActorRef = {
  kind: "ai",
  agentId: "22222222-2222-4222-8222-222222222222",
  runId: "33333333-3333-4333-8333-333333333333",
};
const system: RefundActorRef = { kind: "system" };

describe("open", () => {
  it("opens a request for a paid payment in the actor's own name, with the payment's order and currency, and writes one audit row", async () => {
    const { f, s } = svc();
    const r = await s.open(merchant, SHOP, PAY, body());
    expect(r.created).toBe(true);
    expect(r.refund).toMatchObject({
      paymentId: PAY,
      orderId: ORDER,
      amountMinor: 1000,
      currency: "PKR",
      status: "requested",
      mode: "manual",
      requestedBy: "merchant",
      version: 1,
      decidedAt: null,
    });
    expect(f.state.audits).toEqual(["refund.open"]);
    expect(f.state.txKinds).toEqual(["shop"]);
    expect(f.state.locks).toEqual([PAY]);
  });
  it("the system opens in a job transaction and the AI in an agent transaction, each as itself", async () => {
    const { f, s } = svc();
    expect((await s.open(system, SHOP, PAY, body())).refund.requestedBy).toBe("system");
    expect(
      (await s.open(ai, SHOP, PAY, body({ idempotencyKey: "ref-key-0002" }))).refund.requestedBy,
    ).toBe("ai");
    expect(f.state.txKinds).toEqual(["job", "agent"]);
  });
  it("a status, a mode, a currency, a person or an order in the request is refused: only the backend sets them", async () => {
    const { s } = svc();
    for (const extra of [
      { status: "approved" },
      { mode: "gateway" },
      { currency: "USD" },
      { requestedBy: "merchant" },
      { orderId: ORDER },
      { decidedBy: USER },
    ]) {
      expect(await status(s.open(merchant, SHOP, PAY, body(extra)))).toBe(422);
    }
  });
  it("refuses a bad amount or a reason that is not a code", async () => {
    const { s } = svc();
    for (const a of [0, -5, 1.5, 10_000_000_001])
      expect(await code(s.open(merchant, SHOP, PAY, body({ amountMinor: a })))).toBe(
        "validation_error",
      );
    expect(await code(s.open(merchant, SHOP, PAY, body({ reasonCode: "because" })))).toBe(
      "validation_error",
    );
    expect(await code(s.open(merchant, SHOP, PAY, body({ idempotencyKey: "short" })))).toBe(
      "validation_error",
    );
  });
  it("only a paid payment can be refunded, and never more than is left", async () => {
    const { s } = svc();
    expect(await code(s.open(merchant, SHOP, PAY_UNPAID, body()))).toBe("payment_not_paid");
    expect(await code(s.open(merchant, SHOP, PAY, body({ amountMinor: 5001 })))).toBe(
      "exceeds_payment",
    );
    expect(await code(s.open(merchant, SHOP, "00000000-0000-4000-8000-00000000ffff", body()))).toBe(
      "payment_not_found",
    );
    expect(await code(s.open(merchant, SHOP, "not-a-uuid", body()))).toBe("payment_not_found");
  });
  it("a repeated key answers with the request that exists; the same key for another amount is a 409", async () => {
    const { f, s } = svc();
    const a = await s.open(merchant, SHOP, PAY, body());
    const b = await s.open(merchant, SHOP, PAY, body());
    expect(b).toMatchObject({ created: false, refund: { id: a.refund.id } });
    expect(f.state.refunds.size).toBe(1);
    expect(f.state.audits).toHaveLength(1);
    expect(await code(s.open(merchant, SHOP, PAY, body({ amountMinor: 999 })))).toBe(
      "idempotency_conflict",
    );
  });
  it("an unanswered request counts for nothing; approved refunds do", async () => {
    const { s } = svc();
    const a = await s.open(merchant, SHOP, PAY, body({ amountMinor: 4000 }));
    await s.open(merchant, SHOP, PAY, body({ amountMinor: 4000, idempotencyKey: "ref-key-0002" }));
    await s.approve(USER, SHOP, a.refund.id, { expectedVersion: 1 });
    expect(
      await code(
        s.open(merchant, SHOP, PAY, body({ amountMinor: 1001, idempotencyKey: "ref-key-0003" })),
      ),
    ).toBe("exceeds_payment");
    expect(
      (
        await s.open(
          merchant,
          SHOP,
          PAY,
          body({ amountMinor: 1000, idempotencyKey: "ref-key-0004" }),
        )
      ).created,
    ).toBe(true);
  });
  it("every refund is manual today; a provider refund appears only when the provider can refund", async () => {
    const a = svc();
    expect((await a.s.open(merchant, SHOP, PAY_LINK, body())).refund.mode).toBe("manual");
    const b = svc(makeFake(), { providerCanRefund: (k) => k === "safepay" });
    expect((await b.s.open(merchant, SHOP, PAY_LINK, body())).refund.mode).toBe("gateway");
    expect(
      (await b.s.open(merchant, SHOP, PAY, body({ idempotencyKey: "ref-key-0002" }))).refund.mode,
    ).toBe("manual");
  });
  it("the AI may open ten requests a day and no more", async () => {
    const { s } = svc();
    for (let i = 0; i < 10; i += 1)
      await s.open(ai, SHOP, PAY, body({ amountMinor: 10, idempotencyKey: `ref-ai-key-${i}0` }));
    expect(
      await status(
        s.open(ai, SHOP, PAY, body({ amountMinor: 10, idempotencyKey: "ref-ai-key-99" })),
      ),
    ).toBe(429);
    // a person and the system are not limited by it
    expect(
      (
        await s.open(
          merchant,
          SHOP,
          PAY,
          body({ amountMinor: 10, idempotencyKey: "ref-key-human1" }),
        )
      ).created,
    ).toBe(true);
  });
});

describe("approve, reject", () => {
  it("a merchant approves a request; the amount is checked again with the payment locked", async () => {
    const { f, s } = svc();
    const a = await s.open(merchant, SHOP, PAY, body({ amountMinor: 4000 }));
    const b = await s.open(
      ai,
      SHOP,
      PAY,
      body({ amountMinor: 3000, idempotencyKey: "ref-key-0002" }),
    );
    f.state.locks.length = 0;
    const ok = await s.approve(USER, SHOP, a.refund.id, { expectedVersion: 1 });
    expect(ok).toMatchObject({ status: "approved", version: 2 });
    expect(ok.decidedAt).not.toBeNull();
    expect(f.state.locks).toEqual([PAY]);
    // 4000 is promised: 3000 more does not fit any more
    expect(await code(s.approve(USER, SHOP, b.refund.id, { expectedVersion: 1 }))).toBe(
      "exceeds_payment",
    );
    expect(f.state.audits).toEqual(["refund.open", "refund.open", "refund.approve"]);
  });
  it("a rejection needs a reason; a request that was rejected is final", async () => {
    const { s } = svc();
    const a = await s.open(merchant, SHOP, PAY, body());
    expect(await code(s.reject(USER, SHOP, a.refund.id, { expectedVersion: 1 }))).toBe(
      "validation_error",
    );
    expect(
      await code(s.reject(USER, SHOP, a.refund.id, { expectedVersion: 1, reason: "  " })),
    ).toBe("validation_error");
    const r = await s.reject(USER, SHOP, a.refund.id, { expectedVersion: 1, reason: "item used" });
    expect(r).toMatchObject({ status: "rejected", statusReason: "item used" });
    expect(await code(s.approve(USER, SHOP, a.refund.id, { expectedVersion: 2 }))).toBe(
      "invalid_transition",
    );
  });
  it("a stale version is a conflict; an unknown or bad id is not found; an extra key is refused", async () => {
    const { s } = svc();
    const a = await s.open(merchant, SHOP, PAY, body());
    expect(await code(s.approve(USER, SHOP, a.refund.id, { expectedVersion: 7 }))).toBe(
      "version_conflict",
    );
    expect(
      await code(
        s.approve(USER, SHOP, "00000000-0000-4000-8000-00000000ffff", { expectedVersion: 1 }),
      ),
    ).toBe("refund_not_found");
    expect(await code(s.approve(USER, SHOP, "nope", { expectedVersion: 1 }))).toBe(
      "refund_not_found",
    );
    expect(
      await code(s.approve(USER, SHOP, a.refund.id, { expectedVersion: 1, status: "completed" })),
    ).toBe("validation_error");
  });
});

describe("complete and fail", () => {
  const approved = async (amountMinor = 1000) => {
    const x = svc();
    const a = await x.s.open(merchant, SHOP, PAY, body({ amountMinor }));
    await x.s.approve(USER, SHOP, a.refund.id, { expectedVersion: 1 });
    return { ...x, id: a.refund.id };
  };
  it("the merchant records that the money went back; the payment becomes partly refunded, then refunded", async () => {
    const { f, s, id } = await approved(1000);
    const r = await s.complete(USER, SHOP, id, { expectedVersion: 2, moneyReturned: true });
    expect(r.refund).toMatchObject({ status: "completed", version: 3 });
    expect(r.refund.completedAt).not.toBeNull();
    expect(r.payment).toEqual({ status: "partially_refunded", refundedMinor: 1000 });
    const b = await s.open(
      merchant,
      SHOP,
      PAY,
      body({ amountMinor: 4000, idempotencyKey: "ref-key-0002" }),
    );
    await s.approve(USER, SHOP, b.refund.id, { expectedVersion: 1 });
    const r2 = await s.complete(USER, SHOP, b.refund.id, {
      expectedVersion: 2,
      moneyReturned: true,
    });
    expect(r2.payment).toEqual({ status: "refunded", refundedMinor: 5000 });
    expect(f.state.audits.filter((a) => a === "refund.complete")).toHaveLength(2);
  });
  it("without the merchant's statement, nothing completes; a request that was not approved cannot complete", async () => {
    const { s, id } = await approved();
    for (const extra of [{ moneyReturned: false }, {}, { moneyReturned: "yes" }])
      expect(await code(s.complete(USER, SHOP, id, { expectedVersion: 2, ...extra }))).toBe(
        "validation_error",
      );
    const x = svc();
    const a = await x.s.open(merchant, SHOP, PAY, body());
    expect(
      await code(
        x.s.complete(USER, SHOP, a.refund.id, { expectedVersion: 1, moneyReturned: true }),
      ),
    ).toBe("invalid_transition");
  });
  it("a provider refund is not completed by a person", async () => {
    const x = svc(makeFake(), { providerCanRefund: () => true });
    const a = await x.s.open(merchant, SHOP, PAY_LINK, body());
    await x.s.approve(USER, SHOP, a.refund.id, { expectedVersion: 1 });
    expect(
      await code(
        x.s.complete(USER, SHOP, a.refund.id, { expectedVersion: 2, moneyReturned: true }),
      ),
    ).toBe("invalid_transition");
  });
  it("an approved refund that cannot be made fails with a reason, by the merchant or the system; then it counts for nothing", async () => {
    const { s, id } = await approved(4000);
    expect(await code(s.fail(merchant as never, SHOP, id, { expectedVersion: 2 }))).toBe(
      "validation_error",
    );
    const f1 = await s.fail(system, SHOP, id, { expectedVersion: 2, reason: "wallet closed" });
    expect(f1).toMatchObject({ status: "failed", statusReason: "wallet closed" });
    expect(
      await code(s.complete(USER, SHOP, id, { expectedVersion: 3, moneyReturned: true })),
    ).toBe("invalid_transition");
    expect(
      (
        await s.open(
          merchant,
          SHOP,
          PAY,
          body({ amountMinor: 5000, idempotencyKey: "ref-key-0002" }),
        )
      ).created,
    ).toBe(true);
  });
  it("the AI cannot be given to approve, reject, complete or fail (the types refuse it, and a refund moved by the AI would be refused by the rules)", async () => {
    const { s, id } = await approved();
    // runtime check of the rules with the AI as actor
    expect(await code(s.fail(ai as never, SHOP, id, { expectedVersion: 2, reason: "x" }))).toBe(
      "invalid_transition",
    );
  });
});

describe("openForCancelledOrder", () => {
  it("opens one request for what is left of every paid payment of the order, as the system, and nothing for payments that wait", async () => {
    const { f, s } = svc();
    const r = await s.openForCancelledOrder(SHOP, ORDER);
    expect(r).toEqual({ opened: 2 });
    const all = [...f.state.refunds.values()];
    expect(
      all
        .map((x) => [x.paymentId, x.amountMinor, x.requestedByType, x.status, x.reasonCode])
        .sort(),
    ).toEqual(
      [
        [PAY, 5000, "system", "requested", "order_cancelled_after_payment"],
        [PAY_LINK, 2000, "system", "requested", "order_cancelled_after_payment"],
      ].sort(),
    );
    expect(f.state.audits.filter((a) => a === "refund.open")).toHaveLength(2);
  });
  it("repeating the event opens nothing twice; money already promised or returned is not asked again", async () => {
    const { f, s } = svc();
    await s.openForCancelledOrder(SHOP, ORDER);
    expect(await s.openForCancelledOrder(SHOP, ORDER)).toEqual({ opened: 0 });
    expect(f.state.refunds.size).toBe(2);
    const x = svc();
    const a = await x.s.open(merchant, SHOP, PAY, body({ amountMinor: 5000 }));
    await x.s.approve(USER, SHOP, a.refund.id, { expectedVersion: 1 });
    expect(await x.s.openForCancelledOrder(SHOP, ORDER)).toEqual({ opened: 1 });
  });
  it("a bad order id opens nothing and never throws", async () => {
    expect(await svc().s.openForCancelledOrder(SHOP, "nope")).toEqual({ opened: 0 });
  });
});

describe("reading", () => {
  it("lists the refunds of a payment and of an order, and reads one", async () => {
    const { s } = svc();
    const a = await s.open(merchant, SHOP, PAY, body());
    await s.open(merchant, SHOP, PAY, body({ amountMinor: 200, idempotencyKey: "ref-key-0002" }));
    expect(await s.listForPayment(USER, SHOP, PAY)).toHaveLength(2);
    expect(await s.listForOrder(USER, SHOP, ORDER)).toHaveLength(2);
    expect((await s.get(USER, SHOP, a.refund.id)).id).toBe(a.refund.id);
    expect(await code(s.get(USER, SHOP, "00000000-0000-4000-8000-00000000ffff"))).toBe(
      "refund_not_found",
    );
    expect(await code(s.listForOrder(USER, SHOP, "x"))).toBe("order_not_found");
  });
  it("lists the refunds of the shop by status, newest first, with a limit, and refuses an unknown status or none (phase 127)", async () => {
    const { s } = svc();
    const a = await s.open(merchant, SHOP, PAY, body());
    const b = await s.open(
      merchant,
      SHOP,
      PAY,
      body({ amountMinor: 200, idempotencyKey: "ref-key-0002" }),
    );
    expect((await s.listByStatus(USER, SHOP, ["requested"])).map((r) => r.id)).toEqual([
      b.refund.id,
      a.refund.id,
    ]);
    expect(await s.listByStatus(USER, SHOP, ["requested"], 1)).toHaveLength(1);
    expect(await s.listByStatus(USER, SHOP, ["approved", "processing"])).toEqual([]);
    expect((await s.listByStatus(USER, SHOP, ["requested", "requested"])).length).toBe(2);
    expect(await code(s.listByStatus(USER, SHOP, ["deleted"]))).toBe("validation_error");
    expect(await code(s.listByStatus(USER, SHOP, []))).toBe("validation_error");
    expect(
      await code(
        s.listByStatus(USER, SHOP, [
          "requested",
          "approved",
          "rejected",
          "processing",
          "completed",
          "failed",
          "requested2",
        ]),
      ),
    ).toBe("validation_error");
  });
});

describe("database refusals as answers", () => {
  it("maps the codes of migration 47", () => {
    const e = (c: string) => mapRefundDbError({ code: c }) as HttpError;
    expect([e("CD107").status, e("CD109").status, e("42501").status]).toEqual([403, 403, 403]);
    expect(e("CD110")).toMatchObject({ status: 409, code: "exceeds_payment" });
    expect(e("CD108").code).toBe("invalid_transition");
    expect(e("CD105").code).toBe("invalid_transition");
    expect(e("CD106").code).toBe("version_conflict");
    expect(e("CD111").code).toBe("reason_required");
    expect(e("CD102").code).toBe("refund_not_allowed");
    expect(e("CD104").code).toBe("refund_frozen");
    expect(e("CD100").code).toBe("payment_locked");
    expect(e("23505").code).toBe("refund_conflict");
    expect(e("23514").status).toBe(422);
    const other = new Error("boom");
    expect(mapRefundDbError(other)).toBe(other);
  });
});
