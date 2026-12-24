import { describe, it, expect } from "vitest";

// Phase 106: the shape of the payment API. Requests are strict (no status, level, amount, currency, shop or person); the answer has no picture id, no key and no confirming person.
import {
  openPaymentRequestSchema,
  reviewPaymentRequestSchema,
  cancelPaymentRequestSchema,
  listPaymentsQuerySchema,
  paymentSchema,
  openPaymentResponseSchema,
} from "./api.js";
const U = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
describe("payments api schemas", () => {
  it("open: strict", () => {
    const ok = { order_id: U, method_key: "manual_wallet", idempotency_key: "pay-key-0001" };
    expect(openPaymentRequestSchema.safeParse(ok).success).toBe(true);
    for (const extra of [
      { status: "confirmed" },
      { amount_minor: 1 },
      { currency: "USD" },
      { shop_id: U },
      { verification_level: "merchant_confirmed" },
    ])
      expect(openPaymentRequestSchema.safeParse({ ...ok, ...extra }).success).toBe(false);
    expect(openPaymentRequestSchema.safeParse({ ...ok, method_key: "card" }).success).toBe(false);
    expect(openPaymentRequestSchema.safeParse({ ...ok, idempotency_key: "short" }).success).toBe(
      false,
    );
  });
  it("review: confirm and reject", () => {
    expect(
      reviewPaymentRequestSchema.safeParse({ decision: "confirm", expected_version: 2 }).success,
    ).toBe(true);
    expect(
      reviewPaymentRequestSchema.safeParse({
        decision: "confirm",
        expected_version: 2,
        acknowledge_flags: true,
      }).success,
    ).toBe(true);
    expect(
      reviewPaymentRequestSchema.safeParse({
        decision: "reject",
        expected_version: 2,
        reason: "wrong amount",
      }).success,
    ).toBe(true);
    for (const b of [
      { decision: "reject", expected_version: 2 },
      { decision: "reject", expected_version: 2, reason: "  " },
      { decision: "refund", expected_version: 2 },
      { decision: "confirm", expected_version: 0 },
      { decision: "confirm", expected_version: 2, verification_level: "merchant_confirmed" },
      { decision: "confirm", expected_version: 2, status: "confirmed" },
      {},
    ])
      expect(reviewPaymentRequestSchema.safeParse(b).success, JSON.stringify(b)).toBe(false);
  });
  it("cancel and list", () => {
    expect(cancelPaymentRequestSchema.safeParse({ expected_version: 1, reason: "x" }).success).toBe(
      true,
    );
    expect(cancelPaymentRequestSchema.safeParse({ expected_version: 1 }).success).toBe(false);
    expect(listPaymentsQuerySchema.safeParse({ order_id: U }).success).toBe(true);
    expect(listPaymentsQuerySchema.safeParse({ order_id: U, status: "x" }).success).toBe(false);
    expect(listPaymentsQuerySchema.safeParse({}).success).toBe(false);
  });
  it("response parses a service-shaped payment", () => {
    const p = {
      id: U,
      order_id: U,
      method_key: "cod",
      provider_key: null,
      amount_minor: 5300,
      currency: "PKR",
      status: "pending",
      verification_level: "none",
      reference_claimed: null,
      claimed_amount_minor: null,
      claimed_paid_at: null,
      proof_flags: [],
      proof_received_at: null,
      has_proof_picture: false,
      status_reason: null,
      refunded_minor: 0,
      confirmed_at: null,
      expires_at: null,
      payment_link_url: null,
      version: 1,
      created_at: "2026-12-07T00:00:00.000Z",
    };
    expect(paymentSchema.safeParse(p).success).toBe(true);
    expect(openPaymentResponseSchema.safeParse({ payment: p, created: true }).success).toBe(true);
    expect(paymentSchema.safeParse({ ...p, status: "weird" }).success).toBe(false);
  });
});
