import { describe, expect, it } from "vitest";
import {
  ACCOUNT,
  MEDIA,
  NOW,
  ORDER,
  ORDER2,
  SHOP,
  USER,
  makeFake,
  seedPayment,
} from "./fake-repo.test-support.js";
import { createPaymentsService, mapPaymentDbError } from "./service.js";
import { HttpError } from "../../problem.js";

// Phase 105: the payment service with an in-memory repo. The SQL and the trigger are tested in supabase/tests/payments.sql.
const svc = (f = makeFake()) => ({
  f,
  s: createPaymentsService({ tx: f.tx, repo: f.repo, now: () => NOW }),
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
const open = (over: Record<string, unknown> = {}) => ({
  methodKey: "manual_wallet",
  idempotencyKey: "pay-key-0001",
  providerKey: "easypaisa",
  ...over,
});
const claim = (over: Record<string, unknown> = {}) => ({
  claimedAmountMinor: 5300,
  claimedCurrency: "PKR",
  transactionId: "TXN123456",
  paidAt: "2026-12-06T11:30:00.000Z",
  senderMatches: null,
  extractionConfidence: "high",
  proofMediaId: MEDIA,
  ...over,
});

describe("open", () => {
  it("opens one payment for the full total of an accepted order, with the clock of its method, and writes one audit row", async () => {
    const { f, s } = svc();
    const r = await s.open({ kind: "merchant", userId: USER }, SHOP, ORDER, open());
    expect(r.created).toBe(true);
    expect(r.payment).toMatchObject({
      orderId: ORDER,
      methodKey: "manual_wallet",
      amountMinor: 5300,
      currency: "PKR",
      status: "pending",
      verificationLevel: "none",
      version: 1,
      hasProofPicture: false,
    });
    expect(r.payment.expiresAt).toBe(new Date(NOW.getTime() + 24 * 3_600_000).toISOString());
    expect(f.state.audits).toEqual(["payment.open"]);
    expect(f.state.txKinds).toEqual(["shop"]);
  });
  it("cash on delivery has no clock; a link payment waits 30 minutes and needs its provider and account; the system opens in a job transaction", async () => {
    const { f, s } = svc();
    const cod = await s.open(
      { kind: "system" },
      SHOP,
      ORDER,
      open({ methodKey: "cod", providerKey: null, idempotencyKey: "pay-key-0002" }),
    );
    expect(cod.payment.expiresAt).toBeNull();
    expect(f.state.txKinds).toEqual(["job"]);
    const f2 = svc();
    expect(
      await code(
        f2.s.open(
          { kind: "system" },
          SHOP,
          ORDER,
          open({ methodKey: "gateway_link", providerKey: null }),
        ),
      ),
    ).toBe("validation_error");
    const link = await f2.s.open(
      { kind: "system" },
      SHOP,
      ORDER,
      open({ methodKey: "gateway_link", providerKey: "safepay", integrationAccountId: ACCOUNT }),
    );
    expect(link.payment.expiresAt).toBe(new Date(NOW.getTime() + 30 * 60_000).toISOString());
    const f3 = svc();
    expect(
      await code(
        f3.s.open(
          { kind: "system" },
          SHOP,
          ORDER,
          open({ methodKey: "cod", integrationAccountId: ACCOUNT }),
        ),
      ),
    ).toBe("validation_error");
  });
  it("a status, a level, an amount or a person in the request is refused: only the backend sets them", async () => {
    const { s } = svc();
    for (const extra of [
      { status: "confirmed" },
      { verificationLevel: "merchant_confirmed" },
      { amountMinor: 1 },
      { confirmedBy: USER },
      { currency: "USD" },
    ]) {
      expect(await status(s.open({ kind: "system" }, SHOP, ORDER, open(extra)))).toBe(422);
    }
  });
  it("a repeated key answers with the payment that exists; the same key for another order or method is a 409", async () => {
    const { f, s } = svc();
    const a = await s.open({ kind: "system" }, SHOP, ORDER, open());
    const b = await s.open({ kind: "system" }, SHOP, ORDER, open());
    expect(b).toMatchObject({ created: false, payment: { id: a.payment.id } });
    expect(f.state.payments.size).toBe(1);
    expect(f.state.audits).toHaveLength(1);
    expect(
      await code(
        s.open({ kind: "system" }, SHOP, ORDER, open({ methodKey: "cod", providerKey: null })),
      ),
    ).toBe("idempotency_conflict");
    expect(await code(s.open({ kind: "system" }, SHOP, ORDER2, open()))).toBe(
      "idempotency_conflict",
    );
  });
  it("a draft order, an unknown order, an order that already has a live payment: refused", async () => {
    const { f, s } = svc();
    expect(await code(s.open({ kind: "system" }, SHOP, ORDER2, open()))).toBe("order_not_payable");
    expect(
      await code(s.open({ kind: "system" }, SHOP, "00000000-0000-4000-8000-00000000ffff", open())),
    ).toBe("order_not_found");
    expect(await code(s.open({ kind: "system" }, SHOP, "not-an-id", open()))).toBe(
      "order_not_found",
    );
    await s.open({ kind: "system" }, SHOP, ORDER, open());
    expect(
      await code(s.open({ kind: "system" }, SHOP, ORDER, open({ idempotencyKey: "pay-key-0009" }))),
    ).toBe("payment_exists");
    expect(f.state.payments.size).toBe(1);
  });
  it("after a failed payment the order may get a new one; a cancelled and a failed one are history, not live", async () => {
    const { f, s } = svc();
    seedPayment(f.state, { status: "failed", statusReason: "expired" });
    const r = await s.open(
      { kind: "system" },
      SHOP,
      ORDER,
      open({ idempotencyKey: "pay-key-0003" }),
    );
    expect(r.created).toBe(true);
  });
});

describe("recordProof", () => {
  it("a clean proof moves a manual payment to awaiting_review with level screenshot_checked, and never confirms", async () => {
    const { f, s } = svc();
    const p = seedPayment(f.state);
    const r = await s.recordProof(SHOP, p.id, claim());
    expect(r).toMatchObject({
      passed: true,
      flags: [],
      payment: {
        status: "awaiting_review",
        verificationLevel: "screenshot_checked",
        referenceClaimed: "TXN123456",
        claimedAmountMinor: 5300,
        hasProofPicture: true,
        version: 2,
      },
    });
    expect(r.payment.status).not.toBe("confirmed");
    expect(f.state.audits).toEqual(["payment.proof_recorded"]);
    expect(f.state.txKinds).toEqual(["job"]);
  });
  it("every failed check still reaches the merchant, flagged, with level none: nothing is rejected and nothing is confirmed", async () => {
    const { f, s } = svc();
    const p = seedPayment(f.state);
    const r = await s.recordProof(
      SHOP,
      p.id,
      claim({
        claimedAmountMinor: 5000,
        claimedCurrency: "USD",
        transactionId: null,
        paidAt: "2026-12-05T00:00:00.000Z",
        senderMatches: false,
        extractionConfidence: "low",
      }),
    );
    expect(r.passed).toBe(false);
    expect(r.flags.sort()).toEqual([
      "amount_mismatch",
      "currency_mismatch",
      "low_confidence",
      "outside_time_window",
      "sender_mismatch",
      "transaction_id_missing",
    ]);
    expect(r.payment).toMatchObject({
      status: "awaiting_review",
      verificationLevel: "none",
      proofFlags: expect.arrayContaining(["amount_mismatch"]),
    });
  });
  it("an overpayment, a missing amount and a missing time are flagged too", async () => {
    const { f, s } = svc();
    const p = seedPayment(f.state);
    const r = await s.recordProof(SHOP, p.id, claim({ claimedAmountMinor: 5400, paidAt: null }));
    expect(r.flags.sort()).toEqual(["amount_mismatch", "time_missing"]);
    const q = seedPayment(f.state, { idempotencyKey: "seed-other-1", orderId: ORDER2 });
    const r2 = await s.recordProof(
      SHOP,
      q.id,
      claim({ claimedAmountMinor: null, transactionId: "ZZZ999888" }),
    );
    expect(r2.flags).toContain("amount_missing");
  });
  it("a transaction id quoted by another payment of the shop is a duplicate; the same payment's second proof is not", async () => {
    const { f, s } = svc();
    seedPayment(f.state, {
      status: "confirmed",
      verificationLevel: "merchant_confirmed",
      referenceClaimed: "txn123456",
      confirmedAt: NOW.toISOString(),
      orderId: ORDER2,
    });
    const p = seedPayment(f.state);
    const r = await s.recordProof(SHOP, p.id, claim());
    expect(r.flags).toEqual(["duplicate_transaction_id"]);
    const again = await s.recordProof(SHOP, p.id, claim({ transactionId: "TXN777777" }));
    expect(again.flags).toEqual([]);
    const third = await s.recordProof(SHOP, p.id, claim({ transactionId: "TXN777777" }));
    expect(third.flags).toEqual([]);
  });
  it("a transaction id the database would refuse is read as missing, not stored", async () => {
    const { f, s } = svc();
    const p = seedPayment(f.state);
    const r = await s.recordProof(SHOP, p.id, claim({ transactionId: "Ali Khan paid me" }));
    expect(r.flags).toEqual(["transaction_id_missing"]);
    expect(r.payment.referenceClaimed).toBeNull();
  });
  it("the time window: up to 60 minutes before the payment was opened, up to 5 minutes after now", async () => {
    const { f, s } = svc();
    const p = seedPayment(f.state);
    expect(
      (
        await s.recordProof(
          SHOP,
          p.id,
          claim({ paidAt: new Date(NOW.getTime() - 59 * 60_000).toISOString() }),
        )
      ).flags,
    ).toEqual([]);
    expect(
      (
        await s.recordProof(
          SHOP,
          p.id,
          claim({ paidAt: new Date(NOW.getTime() - 61 * 60_000).toISOString() }),
        )
      ).flags,
    ).toEqual(["outside_time_window"]);
    expect(
      (
        await s.recordProof(
          SHOP,
          p.id,
          claim({ paidAt: new Date(NOW.getTime() + 4 * 60_000).toISOString() }),
        )
      ).flags,
    ).toEqual([]);
    expect(
      (
        await s.recordProof(
          SHOP,
          p.id,
          claim({ paidAt: new Date(NOW.getTime() + 6 * 60_000).toISOString() }),
        )
      ).flags,
    ).toEqual(["outside_time_window"]);
  });
  it("a second proof while under review replaces the first and may change the level between none and screenshot_checked; the picture is kept when the new one has none", async () => {
    const { f, s } = svc();
    const p = seedPayment(f.state);
    const first = await s.recordProof(SHOP, p.id, claim({ claimedAmountMinor: 1 }));
    expect(first.payment.verificationLevel).toBe("none");
    const second = await s.recordProof(SHOP, p.id, claim({ proofMediaId: null }));
    expect(second.payment).toMatchObject({
      status: "awaiting_review",
      verificationLevel: "screenshot_checked",
      hasProofPicture: true,
      version: 3,
    });
  });
  it("only a manual wallet payment takes a proof; a confirmed, failed or cancelled payment does not", async () => {
    const { f, s } = svc();
    const cod = seedPayment(f.state, { methodKey: "cod", providerKey: null, expiresAt: null });
    expect(await code(s.recordProof(SHOP, cod.id, claim()))).toBe("not_manual_payment");
    for (const st of ["confirmed", "failed", "cancelled"] as const) {
      const p = seedPayment(
        f.state,
        st === "confirmed"
          ? { status: st, verificationLevel: "merchant_confirmed" }
          : { status: st, statusReason: "x" },
      );
      expect(await code(s.recordProof(SHOP, p.id, claim()))).toBe("invalid_transition");
    }
  });
  it("a stale version is a conflict; an unknown payment is a 404; a status or a level in the request is refused", async () => {
    const { f, s } = svc();
    const p = seedPayment(f.state);
    expect(await code(s.recordProof(SHOP, p.id, claim({ expectedVersion: 7 })))).toBe(
      "version_conflict",
    );
    expect(await code(s.recordProof(SHOP, "00000000-0000-4000-8000-00000000ffff", claim()))).toBe(
      "payment_not_found",
    );
    expect(await status(s.recordProof(SHOP, p.id, claim({ status: "confirmed" })))).toBe(422);
    expect(
      await status(s.recordProof(SHOP, p.id, claim({ verificationLevel: "provider_confirmed" }))),
    ).toBe(422);
    expect(
      await status(s.recordProof(SHOP, p.id, claim({ extractionConfidence: "certain" }))),
    ).toBe(422);
  });
});

describe("recordProofFromMedia", () => {
  const reading = (over: Record<string, unknown> = {}) => ({
    kind: "payment_screenshot",
    confidence_milli: 900,
    legible: true,
    summary: "receipt",
    needs_merchant: true,
    amount_minor: 5300,
    payment: {
      amount_text: "Rs 53.00",
      currency: "PKR",
      transaction_id: "TXN 123 456",
      paid_at_text: "2026-12-06 16:30",
      sender_text: null,
      receiver_text: null,
      channel_text: "easypaisa",
    },
    ...over,
  });
  it("reads the settled reading of the stored picture in the shop's time zone, and the caller names only the picture", async () => {
    const { f, s } = svc();
    const p = seedPayment(f.state);
    f.state.analyses.set(MEDIA, reading());
    const r = await s.recordProofFromMedia(SHOP, p.id, { mediaId: MEDIA });
    expect(r).toMatchObject({
      passed: true,
      payment: {
        status: "awaiting_review",
        verificationLevel: "screenshot_checked",
        referenceClaimed: "TXN123456",
        hasProofPicture: true,
      },
    });
    expect(
      await status(s.recordProofFromMedia(SHOP, p.id, { mediaId: MEDIA, amountMinor: 1 })),
    ).toBe(422);
    expect(await status(s.recordProofFromMedia(SHOP, p.id, { mediaId: "x" }))).toBe(422);
  });
  it("a time in another zone is read as the shop's zone: 16:30 in Karachi is 11:30 UTC, inside the window; the same text read as UTC would be outside", async () => {
    const { f, s } = svc({ ...makeFake({ timezone: "UTC" }) });
    const p = seedPayment(f.state);
    f.state.analyses.set(MEDIA, reading());
    expect((await s.recordProofFromMedia(SHOP, p.id, { mediaId: MEDIA })).flags).toEqual([
      "outside_time_window",
    ]);
  });
  it("a picture without a reading, or one that is not a payment screenshot, is refused with a clear code and changes nothing", async () => {
    const { f, s } = svc();
    const p = seedPayment(f.state);
    expect(await code(s.recordProofFromMedia(SHOP, p.id, { mediaId: MEDIA }))).toBe(
      "proof_not_readable",
    );
    f.state.analyses.set(MEDIA, reading({ kind: "product_photo" }));
    expect(await code(s.recordProofFromMedia(SHOP, p.id, { mediaId: MEDIA }))).toBe(
      "not_a_payment_picture",
    );
    expect(f.state.payments.get(p.id)?.status).toBe("pending");
    expect(f.state.audits).toEqual([]);
  });
  it("an unclear reading gives a low confidence flag and level none", async () => {
    const { f, s } = svc();
    const p = seedPayment(f.state);
    f.state.analyses.set(MEDIA, reading({ confidence_milli: 400 }));
    const r = await s.recordProofFromMedia(SHOP, p.id, { mediaId: MEDIA });
    expect(r.flags).toEqual(["low_confidence"]);
    expect(r.payment.verificationLevel).toBe("none");
  });
});

describe("review", () => {
  const under = (f: ReturnType<typeof makeFake>, over = {}) =>
    seedPayment(f.state, {
      status: "awaiting_review",
      verificationLevel: "screenshot_checked",
      proofReceivedAt: NOW.toISOString(),
      referenceClaimed: "TXN123456",
      version: 2,
      ...over,
    });
  it("the merchant confirms a clean proof: confirmed with level merchant_confirmed, one audit row, a shop transaction of the person", async () => {
    const { f, s } = svc();
    const p = under(f);
    const r = await s.review(USER, SHOP, p.id, { decision: "confirm", expectedVersion: 2 });
    expect(r).toMatchObject({
      status: "confirmed",
      verificationLevel: "merchant_confirmed",
      version: 3,
    });
    expect(f.state.audits).toEqual(["payment.confirm"]);
    expect(f.state.txKinds).toEqual(["shop"]);
  });
  it("a flagged proof is confirmed only when the merchant says they saw the warnings", async () => {
    const { f, s } = svc();
    const p = under(f, { verificationLevel: "none", proofFlags: ["duplicate_transaction_id"] });
    await expect(
      s.review(USER, SHOP, p.id, { decision: "confirm", expectedVersion: 2 }),
    ).rejects.toMatchObject({ status: 409, code: "flags_not_acknowledged" });
    expect(f.state.payments.get(p.id)?.status).toBe("awaiting_review");
    const r = await s.review(USER, SHOP, p.id, {
      decision: "confirm",
      expectedVersion: 2,
      acknowledgeFlags: true,
    });
    expect(r).toMatchObject({ status: "confirmed", verificationLevel: "merchant_confirmed" });
  });
  it("a rejection needs a reason and makes the payment failed, keeping its level", async () => {
    const { f, s } = svc();
    const p = under(f);
    expect(
      await status(s.review(USER, SHOP, p.id, { decision: "reject", expectedVersion: 2 })),
    ).toBe(422);
    expect(
      await status(
        s.review(USER, SHOP, p.id, { decision: "reject", expectedVersion: 2, reason: "  " }),
      ),
    ).toBe(422);
    const r = await s.review(USER, SHOP, p.id, {
      decision: "reject",
      expectedVersion: 2,
      reason: "amount is wrong",
    });
    expect(r).toMatchObject({
      status: "failed",
      statusReason: "amount is wrong",
      verificationLevel: "screenshot_checked",
    });
    expect(f.state.audits).toEqual(["payment.reject"]);
  });
  it("a proof that was not received yet cannot be confirmed: pending manual, cash on delivery and a link payment are refused by the rules of phase 103", async () => {
    const { f, s } = svc();
    const manual = seedPayment(f.state);
    expect(
      await code(s.review(USER, SHOP, manual.id, { decision: "confirm", expectedVersion: 1 })),
    ).toBe("invalid_transition");
    const cod = seedPayment(f.state, { methodKey: "cod", providerKey: null, expiresAt: null });
    expect(
      await code(s.review(USER, SHOP, cod.id, { decision: "confirm", expectedVersion: 1 })),
    ).toBe("invalid_transition");
    const link = seedPayment(f.state, {
      methodKey: "gateway_link",
      providerKey: "safepay",
      integrationAccountId: ACCOUNT,
    });
    expect(
      await code(s.review(USER, SHOP, link.id, { decision: "confirm", expectedVersion: 1 })),
    ).toBe("invalid_transition");
    for (const p of [manual, cod, link]) expect(f.state.payments.get(p.id)?.status).toBe("pending");
  });
  it("a finished payment cannot be reviewed again; a stale version is a conflict; a level or a status in the request is refused", async () => {
    const { f, s } = svc();
    const p = under(f);
    expect(
      await code(s.review(USER, SHOP, p.id, { decision: "confirm", expectedVersion: 1 })),
    ).toBe("version_conflict");
    expect(
      await status(
        s.review(USER, SHOP, p.id, {
          decision: "confirm",
          expectedVersion: 2,
          verificationLevel: "provider_confirmed",
        }),
      ),
    ).toBe(422);
    expect(
      await status(s.review(USER, SHOP, p.id, { decision: "refund", expectedVersion: 2 })),
    ).toBe(422);
    await s.review(USER, SHOP, p.id, { decision: "confirm", expectedVersion: 2 });
    expect(
      await code(
        s.review(USER, SHOP, p.id, { decision: "reject", expectedVersion: 3, reason: "late" }),
      ),
    ).toBe("invalid_transition");
  });
});

describe("cancel", () => {
  it("a merchant or the system cancels a waiting payment with a reason; the level stays", async () => {
    const { f, s } = svc();
    const a = seedPayment(f.state);
    const r = await s.cancel({ kind: "merchant", userId: USER }, SHOP, a.id, {
      expectedVersion: 1,
      reason: "order cancelled",
    });
    expect(r).toMatchObject({
      status: "cancelled",
      statusReason: "order cancelled",
      verificationLevel: "none",
    });
    const b = seedPayment(f.state, { methodKey: "cod", providerKey: null, expiresAt: null });
    expect(
      (
        await s.cancel({ kind: "system" }, SHOP, b.id, {
          expectedVersion: 1,
          reason: "order cancelled",
        })
      ).status,
    ).toBe("cancelled");
    expect(f.state.audits).toEqual(["payment.cancel", "payment.cancel"]);
  });
  it("a reason is required; a confirmed or cancelled payment cannot be cancelled; only the system cancels an authorized link payment", async () => {
    const { f, s } = svc();
    const a = seedPayment(f.state);
    expect(await status(s.cancel({ kind: "system" }, SHOP, a.id, { expectedVersion: 1 }))).toBe(
      422,
    );
    const done = seedPayment(f.state, {
      status: "confirmed",
      verificationLevel: "merchant_confirmed",
      confirmedAt: NOW.toISOString(),
    });
    expect(
      await code(s.cancel({ kind: "system" }, SHOP, done.id, { expectedVersion: 1, reason: "x" })),
    ).toBe("invalid_transition");
    const auth = seedPayment(f.state, {
      methodKey: "gateway_link",
      providerKey: "safepay",
      integrationAccountId: ACCOUNT,
      status: "authorized",
      verificationLevel: "provider_confirmed",
    });
    expect(
      await code(
        s.cancel({ kind: "merchant", userId: USER }, SHOP, auth.id, {
          expectedVersion: 1,
          reason: "x",
        }),
      ),
    ).toBe("invalid_transition");
    expect(
      (await s.cancel({ kind: "system" }, SHOP, auth.id, { expectedVersion: 1, reason: "voided" }))
        .status,
    ).toBe("cancelled");
  });
});

describe("expireDue", () => {
  it("fails the manual and link payments whose clock ran out, with the reason expired; cash and live ones are left alone", async () => {
    const { f, s } = svc();
    const past = new Date(NOW.getTime() - 60_000).toISOString();
    const future = new Date(NOW.getTime() + 60_000).toISOString();
    const link = seedPayment(f.state, {
      methodKey: "gateway_link",
      providerKey: "safepay",
      integrationAccountId: ACCOUNT,
      expiresAt: past,
    });
    const review = seedPayment(f.state, {
      status: "awaiting_review",
      proofReceivedAt: NOW.toISOString(),
      expiresAt: past,
    });
    const cod = seedPayment(f.state, { methodKey: "cod", providerKey: null, expiresAt: null });
    const later = seedPayment(f.state, { expiresAt: future });
    const confirmed = seedPayment(f.state, {
      status: "confirmed",
      verificationLevel: "merchant_confirmed",
      confirmedAt: NOW.toISOString(),
      expiresAt: past,
    });
    expect(await s.expireDue(SHOP)).toEqual({ expired: 2 });
    expect(f.state.payments.get(link.id)).toMatchObject({
      status: "failed",
      statusReason: "expired",
    });
    expect(f.state.payments.get(review.id)).toMatchObject({
      status: "failed",
      statusReason: "expired",
    });
    for (const p of [cod, later, confirmed])
      expect(f.state.payments.get(p.id)?.status).toBe(p.status);
    expect(f.state.audits).toEqual(["payment.expire", "payment.expire"]);
    expect(f.state.txKinds).toEqual(["job"]);
    expect(await s.expireDue(SHOP)).toEqual({ expired: 0 });
  });
  it("takes at most the limit in one call (between 1 and 200)", async () => {
    const { f, s } = svc();
    const past = new Date(NOW.getTime() - 60_000).toISOString();
    for (let i = 0; i < 3; i += 1) seedPayment(f.state, { expiresAt: past });
    expect(await s.expireDue(SHOP, 2)).toEqual({ expired: 2 });
    expect(await s.expireDue(SHOP, 0)).toEqual({ expired: 1 });
  });
});

describe("get and listForOrder", () => {
  it("answers through the shop transaction of the person; an unknown or malformed id is a 404", async () => {
    const { f, s } = svc();
    const p = seedPayment(f.state);
    expect((await s.get(USER, SHOP, p.id)).id).toBe(p.id);
    expect(await code(s.get(USER, SHOP, "nope"))).toBe("payment_not_found");
    expect(await code(s.get(USER, SHOP, "00000000-0000-4000-8000-00000000ffff"))).toBe(
      "payment_not_found",
    );
    expect((await s.listForOrder(USER, SHOP, ORDER)).map((x) => x.id)).toEqual([p.id]);
    expect(await code(s.listForOrder(USER, SHOP, "nope"))).toBe("order_not_found");
    expect(f.state.txKinds.every((k) => k === "shop")).toBe(true);
  });
  it("the view never holds the proof picture's id, the key or the person who confirmed", async () => {
    const { f, s } = svc();
    const p = seedPayment(f.state, { proofMediaId: MEDIA, confirmedBy: USER });
    const v = await s.get(USER, SHOP, p.id);
    expect(Object.keys(v)).not.toContain("proofMediaId");
    expect(Object.keys(v)).not.toContain("idempotencyKey");
    expect(Object.keys(v)).not.toContain("confirmedBy");
    expect(v.hasProofPicture).toBe(true);
  });
});

describe("mapPaymentDbError", () => {
  const e = (code: string) => Object.assign(new Error("db"), { code });
  it("gives each refusal of migration 46 a clear answer; anything else passes through", () => {
    const table: [string, number, string][] = [
      ["42501", 403, "forbidden"],
      ["CD096", 403, "forbidden"],
      ["CD098", 403, "forbidden"],
      ["CD091", 409, "payment_not_allowed"],
      ["CD093", 409, "payment_frozen"],
      ["CD094", 409, "invalid_transition"],
      ["CD097", 409, "invalid_transition"],
      ["CD095", 409, "version_conflict"],
      ["23505", 409, "payment_conflict"],
      ["CD099", 409, "verification_level"],
      ["CD100", 409, "refunds_not_available"],
      ["CD101", 409, "reason_required"],
      ["23503", 422, "validation_error"],
      ["23514", 422, "validation_error"],
    ];
    for (const [c, st, cd] of table)
      expect(mapPaymentDbError(e(c)), c).toMatchObject({ status: st, code: cd });
    const other = new Error("boom");
    expect(mapPaymentDbError(other)).toBe(other);
  });
  it("a database refusal inside a call comes out as the mapped answer", async () => {
    const { f, s } = svc();
    const p = seedPayment(f.state, {
      status: "awaiting_review",
      verificationLevel: "none",
      proofReceivedAt: NOW.toISOString(),
      version: 2,
    });
    f.repo.transition = async () => {
      throw e("CD098");
    };
    expect(
      await code(
        s.review(USER, SHOP, p.id, {
          decision: "confirm",
          expectedVersion: 2,
          acknowledgeFlags: true,
        }),
      ),
    ).toBe("forbidden");
  });
});

describe("cancelForOrder", () => {
  it("cancels what waits (pending, under review, authorized) with the reason; confirmed money is not touched and is written to the audit log", async () => {
    const { f, s } = svc();
    const a = seedPayment(f.state, { orderId: ORDER });
    const b = seedPayment(f.state, {
      orderId: ORDER,
      status: "awaiting_review",
      proofReceivedAt: NOW.toISOString(),
      version: 2,
    });
    const c = seedPayment(f.state, {
      orderId: ORDER,
      methodKey: "gateway_link",
      providerKey: "safepay",
      integrationAccountId: ACCOUNT,
      status: "authorized",
      verificationLevel: "provider_confirmed",
    });
    const paid = seedPayment(f.state, {
      orderId: ORDER,
      status: "confirmed",
      verificationLevel: "merchant_confirmed",
      confirmedAt: NOW.toISOString(),
    });
    const failed = seedPayment(f.state, {
      orderId: ORDER,
      status: "failed",
      statusReason: "expired",
    });
    const other = seedPayment(f.state, { orderId: ORDER2 });
    expect(await s.cancelForOrder(SHOP, ORDER, "order_cancelled")).toEqual({
      cancelled: 3,
      needsRefund: 1,
    });
    for (const p of [a, b, c])
      expect(f.state.payments.get(p.id)).toMatchObject({
        status: "cancelled",
        statusReason: "order_cancelled",
      });
    expect(f.state.payments.get(paid.id)?.status).toBe("confirmed");
    expect(f.state.payments.get(failed.id)?.status).toBe("failed");
    expect(f.state.payments.get(other.id)?.status).toBe("pending");
    expect(f.state.audits.sort()).toEqual([
      "payment.cancel",
      "payment.cancel",
      "payment.cancel",
      "payment.paid_order_cancelled",
    ]);
    expect(f.state.txKinds).toEqual(["job"]);
    expect(await s.cancelForOrder(SHOP, ORDER, "order_cancelled")).toEqual({
      cancelled: 0,
      needsRefund: 1,
    });
  });
  it("an order without payments is fine; an odd id is a 404", async () => {
    const { s } = svc();
    expect(await s.cancelForOrder(SHOP, ORDER, "order_cancelled")).toEqual({
      cancelled: 0,
      needsRefund: 0,
    });
    expect(await code(s.cancelForOrder(SHOP, "nope", "order_cancelled"))).toBe("order_not_found");
  });
});

describe("recordProofForPicture", () => {
  const CONV = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const reading = {
    kind: "payment_screenshot",
    confidence_milli: 900,
    legible: true,
    summary: "r",
    needs_merchant: true,
    amount_minor: 5300,
    payment: {
      amount_text: "Rs 53.00",
      currency: "PKR",
      transaction_id: "TXN123456",
      paid_at_text: "2026-12-06 16:30",
      sender_text: null,
      receiver_text: null,
      channel_text: null,
    },
  };
  it("the picture of a conversation becomes the proof of the ONE manual payment of that customer that waits", async () => {
    const { f, s } = svc();
    const p = seedPayment(f.state);
    f.state.conversations.set(CONV, [ORDER]);
    f.state.analyses.set(MEDIA, reading);
    expect(await s.recordProofForPicture(SHOP, { conversationId: CONV, mediaId: MEDIA })).toEqual({
      recorded: true,
    });
    expect(f.state.payments.get(p.id)).toMatchObject({
      status: "awaiting_review",
      verificationLevel: "screenshot_checked",
      proofMediaId: MEDIA,
    });
  });
  it("with no waiting payment, or several, nothing is guessed and nothing changes", async () => {
    const { f, s } = svc();
    f.state.analyses.set(MEDIA, reading);
    expect(await s.recordProofForPicture(SHOP, { conversationId: CONV, mediaId: MEDIA })).toEqual({
      recorded: false,
      reason: "no_waiting_payment",
    });
    const a = seedPayment(f.state, { orderId: ORDER });
    const b = seedPayment(f.state, { orderId: ORDER2 });
    f.state.conversations.set(CONV, [ORDER, ORDER2]);
    expect(await s.recordProofForPicture(SHOP, { conversationId: CONV, mediaId: MEDIA })).toEqual({
      recorded: false,
      reason: "several_waiting_payments",
    });
    for (const p of [a, b]) expect(f.state.payments.get(p.id)?.status).toBe("pending");
    expect(f.state.audits).toEqual([]);
  });
  it("a picture that is not readable or not a payment screenshot is a finished event with a reason; a cash payment does not wait for a proof", async () => {
    const { f, s } = svc();
    const p = seedPayment(f.state);
    f.state.conversations.set(CONV, [ORDER]);
    expect(await s.recordProofForPicture(SHOP, { conversationId: CONV, mediaId: MEDIA })).toEqual({
      recorded: false,
      reason: "not_readable",
    });
    f.state.analyses.set(MEDIA, { ...reading, kind: "product_photo" });
    expect(await s.recordProofForPicture(SHOP, { conversationId: CONV, mediaId: MEDIA })).toEqual({
      recorded: false,
      reason: "not_a_payment_picture",
    });
    expect(f.state.payments.get(p.id)?.status).toBe("pending");
    const g = svc();
    seedPayment(g.f.state, { methodKey: "cod", providerKey: null, expiresAt: null });
    g.f.state.conversations.set(CONV, [ORDER]);
    expect(await g.s.recordProofForPicture(SHOP, { conversationId: CONV, mediaId: MEDIA })).toEqual(
      { recorded: false, reason: "no_waiting_payment" },
    );
  });
});

describe("confirmCodForDelivery (phase 119)", () => {
  const DEL = { deliveryId: "cccccccc-cccc-4ccc-8ccc-cccccccccc01" };
  it("confirms the pending cash payment when the collected cash covers it, with the merchant level, an audit row and a job transaction", async () => {
    const { f, s } = svc();
    const p = seedPayment(f.state, {
      orderId: ORDER,
      methodKey: "cod",
      providerKey: null,
      amountMinor: 5300,
    });
    expect(await s.confirmCodForDelivery(SHOP, ORDER, { ...DEL, collectedMinor: 5300 })).toEqual({
      confirmed: true,
    });
    expect(f.state.payments.get(p.id)).toMatchObject({
      status: "confirmed",
      verificationLevel: "merchant_confirmed",
    });
    expect(f.state.audits).toEqual(["payment.confirm_cod"]);
    expect(f.state.txKinds).toEqual(["job"]);
  });
  it("more cash than the total is fine (the excess is in the audit log); repeating it changes nothing", async () => {
    const { f, s } = svc();
    seedPayment(f.state, {
      orderId: ORDER,
      methodKey: "cod",
      providerKey: null,
      amountMinor: 5300,
    });
    expect(await s.confirmCodForDelivery(SHOP, ORDER, { ...DEL, collectedMinor: 6000 })).toEqual({
      confirmed: true,
    });
    expect(await s.confirmCodForDelivery(SHOP, ORDER, { ...DEL, collectedMinor: 6000 })).toEqual({
      confirmed: false,
      reason: "already_confirmed",
    });
    expect(f.state.audits).toEqual(["payment.confirm_cod"]);
  });
  it("a shortage is NOT confirmed: the payment stays pending and the shortage is written to the audit log", async () => {
    const { f, s } = svc();
    const p = seedPayment(f.state, {
      orderId: ORDER,
      methodKey: "cod",
      providerKey: null,
      amountMinor: 5300,
    });
    expect(await s.confirmCodForDelivery(SHOP, ORDER, { ...DEL, collectedMinor: 5000 })).toEqual({
      confirmed: false,
      reason: "short_cash",
    });
    expect(f.state.payments.get(p.id)?.status).toBe("pending");
    expect(f.state.audits).toEqual(["payment.cod_short"]);
  });
  it("only a cash on delivery payment that waits is confirmed; other methods and other orders are left alone", async () => {
    const { f, s } = svc();
    const wallet = seedPayment(f.state, { orderId: ORDER });
    const other = seedPayment(f.state, {
      orderId: ORDER2,
      methodKey: "cod",
      providerKey: null,
      amountMinor: 900,
    });
    expect(await s.confirmCodForDelivery(SHOP, ORDER, { ...DEL, collectedMinor: 9999 })).toEqual({
      confirmed: false,
      reason: "no_cod_payment",
    });
    expect(f.state.payments.get(wallet.id)?.status).toBe("pending");
    expect(f.state.payments.get(other.id)?.status).toBe("pending");
    expect(await code(s.confirmCodForDelivery(SHOP, "nope", { ...DEL, collectedMinor: 1 }))).toBe(
      "order_not_found",
    );
  });
});
