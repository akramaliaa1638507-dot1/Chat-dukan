import { describe, expect, it } from "vitest";
import { refundOutcome, screenshotChecks } from "./checks.js";
import type { ProofFacts } from "./checks.js";

// Phase 103: the layered checks of a manual payment proof and the refund arithmetic, pure.
const facts = (over: Partial<ProofFacts> = {}): ProofFacts => ({
  expectedAmountMinor: 5300,
  currency: "PKR",
  claimedAmountMinor: 5300,
  claimedCurrency: "PKR",
  transactionId: "TXN123456",
  transactionIdSeenInShop: false,
  paidAt: new Date("2026-12-06T10:00:00Z"),
  windowStart: new Date("2026-12-06T09:00:00Z"),
  windowEnd: new Date("2026-12-06T12:00:00Z"),
  senderMatches: true,
  extractionConfidence: "high",
  ...over,
});

describe("screenshotChecks", () => {
  it("everything right: passed, no flags", () => {
    expect(screenshotChecks(facts())).toEqual({ passed: true, flags: [] });
  });
  it("an unknown sender is not a failure; a known sender that does not match is", () => {
    expect(screenshotChecks(facts({ senderMatches: null })).passed).toBe(true);
    expect(screenshotChecks(facts({ senderMatches: false }))).toEqual({
      passed: false,
      flags: ["sender_mismatch"],
    });
  });
  it("the amount must be exactly the expected one: less, more, unreadable or odd all flag", () => {
    expect(screenshotChecks(facts({ claimedAmountMinor: 5299 })).flags).toEqual([
      "amount_mismatch",
    ]);
    expect(screenshotChecks(facts({ claimedAmountMinor: 5301 })).flags).toEqual([
      "amount_mismatch",
    ]);
    expect(screenshotChecks(facts({ claimedAmountMinor: null })).flags).toEqual(["amount_missing"]);
    expect(screenshotChecks(facts({ claimedAmountMinor: 5300.5 })).flags).toEqual([
      "amount_mismatch",
    ]);
    expect(screenshotChecks(facts({ claimedCurrency: "USD" })).flags).toEqual([
      "currency_mismatch",
    ]);
    expect(screenshotChecks(facts({ claimedCurrency: null })).passed).toBe(true);
  });
  it("the transaction id: missing, blank, or already seen anywhere in the shop", () => {
    expect(screenshotChecks(facts({ transactionId: null })).flags).toEqual([
      "transaction_id_missing",
    ]);
    expect(screenshotChecks(facts({ transactionId: "   " })).flags).toEqual([
      "transaction_id_missing",
    ]);
    expect(screenshotChecks(facts({ transactionIdSeenInShop: true })).flags).toEqual([
      "duplicate_transaction_id",
    ]);
    expect(
      screenshotChecks(facts({ transactionId: null, transactionIdSeenInShop: true })).flags,
    ).toEqual(["transaction_id_missing"]);
  });
  it("the time must be inside the window, edges included; a missing or invalid time flags", () => {
    expect(screenshotChecks(facts({ paidAt: new Date("2026-12-06T09:00:00Z") })).passed).toBe(true);
    expect(screenshotChecks(facts({ paidAt: new Date("2026-12-06T12:00:00Z") })).passed).toBe(true);
    expect(screenshotChecks(facts({ paidAt: new Date("2026-12-06T08:59:59Z") })).flags).toEqual([
      "outside_time_window",
    ]);
    expect(screenshotChecks(facts({ paidAt: new Date("2026-12-06T12:00:01Z") })).flags).toEqual([
      "outside_time_window",
    ]);
    expect(screenshotChecks(facts({ paidAt: null })).flags).toEqual(["time_missing"]);
    expect(screenshotChecks(facts({ paidAt: new Date("nope") })).flags).toEqual(["time_missing"]);
  });
  it("a low confidence reading flags, medium does not", () => {
    expect(screenshotChecks(facts({ extractionConfidence: "low" })).flags).toEqual([
      "low_confidence",
    ]);
    expect(screenshotChecks(facts({ extractionConfidence: "medium" })).passed).toBe(true);
  });
  it("every problem is reported together, in a fixed order", () => {
    const r = screenshotChecks(
      facts({
        claimedAmountMinor: 1,
        claimedCurrency: "USD",
        transactionIdSeenInShop: true,
        paidAt: null,
        senderMatches: false,
        extractionConfidence: "low",
      }),
    );
    expect(r).toEqual({
      passed: false,
      flags: [
        "amount_mismatch",
        "currency_mismatch",
        "duplicate_transaction_id",
        "time_missing",
        "sender_mismatch",
        "low_confidence",
      ],
    });
  });
});

describe("refundOutcome", () => {
  it("a part refund is partially_refunded, the rest makes it refunded", () => {
    expect(refundOutcome(5000, 0, 2000)).toEqual({
      ok: true,
      status: "partially_refunded",
      totalRefundedMinor: 2000,
    });
    expect(refundOutcome(5000, 2000, 3000)).toEqual({
      ok: true,
      status: "refunded",
      totalRefundedMinor: 5000,
    });
    expect(refundOutcome(5000, 0, 5000)).toEqual({
      ok: true,
      status: "refunded",
      totalRefundedMinor: 5000,
    });
  });
  it("the refunds never add up to more than the payment", () => {
    expect(refundOutcome(5000, 2000, 3001)).toEqual({ ok: false, code: "exceeds_payment" });
    expect(refundOutcome(5000, 0, 5001)).toEqual({ ok: false, code: "exceeds_payment" });
  });
  it("zero, negative, fractional and unsafe amounts are refused", () => {
    for (const [p, a, r] of [
      [5000, 0, 0],
      [5000, 0, -1],
      [5000, 0, 1.5],
      [5000, -1, 10],
      [5000, 6000, 1],
      [Number.NaN, 0, 1],
      [5000, 0, Number.MAX_SAFE_INTEGER + 2],
    ] as const)
      expect(refundOutcome(p, a, r), `${p},${a},${r}`).toMatchObject({ ok: false });
    expect(refundOutcome(5000, 6000, 1)).toEqual({ ok: false, code: "bad_amount" });
  });
});
