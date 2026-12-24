import { describe, expect, it } from "vitest";
import {
  convertRecommendationRequestSchema,
  dismissRecommendationRequestSchema,
  listRecommendationsQuerySchema,
  recommendationSchema,
} from "./api.js";

const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("recommendation API contract (phase 124)", () => {
  it("a convert request needs a version and a key; the amount and the reason are optional", () => {
    expect(
      convertRecommendationRequestSchema.safeParse({
        expected_version: 1,
        idempotency_key: "key-12345678",
      }).success,
    ).toBe(true);
    expect(
      convertRecommendationRequestSchema.safeParse({
        expected_version: 1,
        idempotency_key: "key-12345678",
        amount_minor: 2500,
        reason_code: "goodwill",
      }).success,
    ).toBe(true);
    expect(
      convertRecommendationRequestSchema.safeParse({ idempotency_key: "key-12345678" }).success,
    ).toBe(false);
    expect(convertRecommendationRequestSchema.safeParse({ expected_version: 1 }).success).toBe(
      false,
    );
    expect(
      convertRecommendationRequestSchema.safeParse({
        expected_version: 1,
        idempotency_key: "short",
      }).success,
    ).toBe(false);
  });
  it("a request cannot name a status, a currency, a payment, a person or a shop (strict)", () => {
    for (const extra of [
      { status: "converted" },
      { currency: "USD" },
      { payment_id: ID },
      { decided_by: ID },
      { shop_id: ID },
      { max_refundable_minor: 999999 },
    ]) {
      expect(
        convertRecommendationRequestSchema.safeParse({
          expected_version: 1,
          idempotency_key: "key-12345678",
          ...extra,
        }).success,
        JSON.stringify(extra),
      ).toBe(false);
      expect(
        dismissRecommendationRequestSchema.safeParse({ expected_version: 1, ...extra }).success,
        JSON.stringify(extra),
      ).toBe(false);
    }
  });
  it("an amount is a positive whole number of minor units; a reason is one of the known codes", () => {
    for (const bad of [0, -5, 10.5, 10_000_000_001])
      expect(
        convertRecommendationRequestSchema.safeParse({
          expected_version: 1,
          idempotency_key: "key-12345678",
          amount_minor: bad,
        }).success,
        String(bad),
      ).toBe(false);
    expect(
      convertRecommendationRequestSchema.safeParse({
        expected_version: 1,
        idempotency_key: "key-12345678",
        reason_code: "because",
      }).success,
    ).toBe(false);
    expect(
      dismissRecommendationRequestSchema.safeParse({
        expected_version: 1,
        reason_code: "free text here",
      }).success,
    ).toBe(false);
    expect(
      dismissRecommendationRequestSchema.safeParse({
        expected_version: 1,
        reason_code: "not_needed",
      }).success,
    ).toBe(true);
    expect(dismissRecommendationRequestSchema.safeParse({ expected_version: 1 }).success).toBe(
      true,
    );
  });
  it("the list query is strict, takes a limit as text from the URL and an optional status", () => {
    expect(listRecommendationsQuerySchema.parse({ limit: "20", status: "open" })).toEqual({
      limit: 20,
      status: "open",
    });
    expect(listRecommendationsQuerySchema.safeParse({}).success).toBe(true);
    expect(listRecommendationsQuerySchema.safeParse({ limit: "0" }).success).toBe(false);
    expect(listRecommendationsQuerySchema.safeParse({ limit: "51" }).success).toBe(false);
    expect(listRecommendationsQuerySchema.safeParse({ status: "deleted" }).success).toBe(false);
    expect(listRecommendationsQuerySchema.safeParse({ shop_id: ID }).success).toBe(false);
  });
  it("an answer holds amounts, codes and the assistant's words, and no name or contact", () => {
    const ok = {
      id: ID,
      kind: "refund",
      order_id: ID,
      payment_id: ID,
      delivery_id: null,
      return_id: null,
      currency: "PKR",
      max_refundable_minor: 5000,
      suggested_amount_minor: 5000,
      reason_code: "order_cancelled_after_payment",
      confidence: "high",
      rationale: "The order was cancelled after payment.",
      status: "open",
      status_reason: null,
      converted_to_id: null,
      decided_at: null,
      version: 1,
      created_at: "2026-12-15T10:00:00.000Z",
    };
    expect(recommendationSchema.safeParse(ok).success).toBe(true);
    expect(recommendationSchema.safeParse({ ...ok, suggested_amount_minor: 0 }).success).toBe(
      false,
    );
    expect(recommendationSchema.safeParse({ ...ok, currency: "pkr" }).success).toBe(false);
    expect(
      Object.keys(recommendationSchema.shape).some((k) =>
        /name|phone|email|address|contact|message/.test(k),
      ),
    ).toBe(false);
  });
});
