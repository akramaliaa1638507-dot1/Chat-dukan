import { describe, expect, it } from "vitest";
import {
  backoffMs,
  canMoveAttempt,
  checkQuoteUsable,
  decideAfterBooking,
  decideAfterLookup,
} from "./recovery.js";
import type { RecoveryContext } from "./recovery.js";
import {
  normalizePlace,
  priceFromCard,
  requestFingerprint,
  selectRateCard,
  weightBand,
} from "./pricing.js";
import { blendReliability, checkFeeLimits, selectProvider } from "./selection.js";
import { DEFAULT_POLICY } from "./types.js";
import type { CandidateInput, DeliveryRequest, PolicyRow, RateCardRow } from "./types.js";

const req: DeliveryRequest = {
  country: "PK",
  city: "Karachi",
  pickupCity: "Lahore",
  weightKg: 2.5,
  codAmountMinor: 0,
  orderValueMinor: 500000,
  currency: "PKR",
  serviceLevel: "standard",
};
const card = (over: Partial<RateCardRow> = {}): RateCardRow => ({
  source: "rate_card",
  courier_key: "a",
  country_code: "PK",
  service_level: "standard",
  weight_from_kg: 1,
  weight_to_kg: null,
  currency: "PKR",
  base_fee_minor: 20000,
  per_kg_fee_minor: 5000,
  cod_fee_minor: 5000,
  cod_fee_bp: 100,
  eta_min_minutes: 1440,
  eta_max_minutes: 2880,
  valid_from: "2026-01-01T00:00:00.000Z",
  valid_to: null,
  active: true,
  ...over,
});
const NOW = new Date("2026-11-07T10:00:00.000Z");

describe("pricing", () => {
  it("base plus extra whole kilograms above the band start", () => {
    expect(priceFromCard(card(), req)?.feeMinor).toBe(30000); // 2.5 kg, 1 kg included: ceil(1.5) = 2 extra kg
  });
  it("cash on delivery adds the fixed fee and a share of the amount", () => {
    expect(priceFromCard(card(), { ...req, codAmountMinor: 100000 })?.feeMinor).toBe(36000); // 30000 + 5000 + 1% of 100000
  });
  it("refuses a result outside the allowed range", () => {
    expect(
      priceFromCard(card({ base_fee_minor: 1_000_000_000, per_kg_fee_minor: 1_000_000_000 }), req),
    ).toBeNull();
  });
  it("picks the shop's own rate before the platform card, the most specific band next, and ignores cards that do not fit", () => {
    const cards = [
      card({ base_fee_minor: 1 }),
      card({ source: "shop_rate", base_fee_minor: 2 }),
      card({ weight_from_kg: 2, base_fee_minor: 3 }),
    ];
    expect(selectRateCard(cards, "a", req, NOW)?.base_fee_minor).toBe(2);
    expect(
      selectRateCard(
        cards.filter((c) => c.source === "rate_card"),
        "a",
        req,
        NOW,
      )?.base_fee_minor,
    ).toBe(3);
    expect(selectRateCard([card({ active: false })], "a", req, NOW)).toBeNull();
    expect(
      selectRateCard([card({ valid_to: "2026-06-01T00:00:00.000Z" })], "a", req, NOW),
    ).toBeNull();
    expect(selectRateCard([card({ weight_to_kg: 2.5 })], "a", req, NOW)).toBeNull(); // upper limit is exclusive
    expect(selectRateCard([card()], "b", req, NOW)).toBeNull();
    expect(selectRateCard([card({ currency: "USD" })], "a", req, NOW)).toBeNull();
  });
});

describe("fingerprint holds no personal data and ignores spelling noise", () => {
  it("is the same for the same coarse question", () => {
    expect(requestFingerprint(req)).toBe(requestFingerprint({ ...req, city: "  KARACHI. " }));
    expect(requestFingerprint(req)).toBe(requestFingerprint({ ...req, weightKg: 2.1 })); // same half kilo band
    expect(requestFingerprint(req)).not.toBe(requestFingerprint({ ...req, weightKg: 3.1 }));
    expect(requestFingerprint(req)).not.toBe(requestFingerprint({ ...req, codAmountMinor: 1 }));
    expect(requestFingerprint(req)).toMatch(/^[0-9a-f]{64}$/);
  });
  it("normalizes places and weight bands", () => {
    expect(normalizePlace("  Gulshan-e-Iqbal,  Block 5 ")).toBe("gulshan e iqbal block 5");
    expect(weightBand(2.01)).toBe(2.5);
    expect(weightBand(2)).toBe(2);
  });
});

const cand = (
  key: string,
  fee: number,
  etaMax: number,
  rel: number,
  over: Partial<CandidateInput> = {},
): CandidateInput => ({
  courierKey: key,
  priority: 100,
  serviceable: true,
  codSupported: true,
  maxWeightKg: null,
  reliabilityBp: rel,
  quote: {
    feeMinor: fee,
    etaMinMinutes: Math.floor(etaMax / 2),
    etaMaxMinutes: etaMax,
    source: "rate_card",
  },
  ...over,
});
const policy = (over: Partial<PolicyRow> = {}): PolicyRow => ({ ...DEFAULT_POLICY, ...over });

describe("provider selection (deterministic)", () => {
  it("scores price, ETA and reliability with the merchant's weights", () => {
    const r = selectProvider(
      [cand("a", 30000, 2880, 8000), cand("b", 20000, 4320, 9000)],
      req,
      policy(),
      { spentTodayMinor: 0 },
    );
    expect(r.chosen?.courierKey).toBe("b");
    expect(r.chosen?.totalScore).toBe(88);
    expect(r.reason).toBe("best_score");
    expect(
      selectProvider(
        [cand("a", 30000, 2880, 8000), cand("b", 20000, 4320, 9000)],
        req,
        policy({ weight_price: 0, weight_eta: 100, weight_reliability: 0 }),
        { spentTodayMinor: 0 },
      ).chosen?.courierKey,
    ).toBe("a");
  });
  it("gives the same answer for the same input, and ties go to priority, then fee, then key", () => {
    const tie = [
      cand("b", 1000, 1000, 8000, { priority: 5 }),
      cand("a", 1000, 1000, 8000, { priority: 5 }),
    ];
    expect(selectProvider(tie, req, policy(), { spentTodayMinor: 0 }).chosen?.courierKey).toBe("a");
    expect(
      selectProvider([...tie].reverse(), req, policy(), { spentTodayMinor: 0 }).chosen?.courierKey,
    ).toBe("a");
    const prio = [
      cand("a", 1000, 1000, 8000, { priority: 50 }),
      cand("b", 1000, 1000, 8000, { priority: 10 }),
    ];
    expect(selectProvider(prio, req, policy(), { spentTodayMinor: 0 }).chosen?.courierKey).toBe(
      "b",
    );
  });
  it("rejects what cannot serve the request, with the reason", () => {
    const r = selectProvider(
      [
        cand("far", 1000, 1000, 8000, { serviceable: false }),
        cand("heavy", 1000, 1000, 8000, { maxWeightKg: 2 }),
        cand("noprice", 1, 1, 1, { quote: null }),
        cand("ok", 5000, 1000, 8000),
      ],
      req,
      policy(),
      { spentTodayMinor: 0 },
    );
    expect(r.chosen?.courierKey).toBe("ok");
    expect(r.reason).toBe("only_option");
    expect(Object.fromEntries(r.rejected.map((x) => [x.courierKey, x.reason]))).toEqual({
      far: "not_serviceable",
      heavy: "too_heavy",
      noprice: "no_price",
    });
  });
  it("cash on delivery needs a provider that supports it and a policy that allows it", () => {
    const withCod = { ...req, codAmountMinor: 100000 };
    expect(
      selectProvider([cand("a", 1000, 1000, 8000, { codSupported: false })], withCod, policy(), {
        spentTodayMinor: 0,
      }).rejected[0]?.reason,
    ).toBe("cod_not_supported");
    expect(
      selectProvider([cand("a", 1000, 1000, 8000)], withCod, policy({ cod_allowed: false }), {
        spentTodayMinor: 0,
      }).rejected[0]?.reason,
    ).toBe("cod_not_allowed");
  });
  it("applies hard limits per candidate, so a cheaper provider can still pass", () => {
    const r = selectProvider(
      [cand("pricey", 90000, 1000, 9000), cand("cheap", 10000, 4000, 7000)],
      req,
      policy({ max_delivery_fee_minor: 50000 }),
      { spentTodayMinor: 0 },
    );
    expect(r.chosen?.courierKey).toBe("cheap");
    expect(r.rejected).toEqual([{ courierKey: "pricey", reason: "fee_over_limit" }]);
  });
  it("limit checks: fee cap, share of the order, daily spend", () => {
    expect(checkFeeLimits(60000, 500000, policy({ max_delivery_fee_minor: 50000 }), 0).reason).toBe(
      "fee_over_limit",
    );
    expect(checkFeeLimits(60000, 500000, policy({ max_fee_bp_of_order: 1000 }), 0).reason).toBe(
      "fee_over_order_share",
    ); // 10% of 500000 = 50000
    expect(checkFeeLimits(50000, 500000, policy({ max_fee_bp_of_order: 1000 }), 0).allowed).toBe(
      true,
    );
    expect(
      checkFeeLimits(30000, 500000, policy({ daily_spend_limit_minor: 100000 }), 80000).reason,
    ).toBe("daily_limit_reached");
    expect(
      checkFeeLimits(20000, 500000, policy({ daily_spend_limit_minor: 100000 }), 80000).allowed,
    ).toBe(true);
  });
  it("a preferred courier wins only when it is eligible", () => {
    const list = [cand("a", 1000, 1000, 9000), cand("b", 5000, 5000, 5000)];
    expect(
      selectProvider(list, req, policy({ preferred_courier_key: "b" }), { spentTodayMinor: 0 })
        .reason,
    ).toBe("preferred_courier");
    expect(
      selectProvider(list, req, policy({ preferred_courier_key: "b" }), { spentTodayMinor: 0 })
        .chosen?.courierKey,
    ).toBe("b");
    expect(
      selectProvider(
        [cand("a", 1000, 1000, 9000), cand("b", 5000, 5000, 5000, { serviceable: false })],
        req,
        policy({ preferred_courier_key: "b" }),
        { spentTodayMinor: 0 },
      ).chosen?.courierKey,
    ).toBe("a");
  });
  it("after a failure the provider already tried is skipped and the reason says so", () => {
    const r = selectProvider(
      [cand("a", 1000, 1000, 9000), cand("b", 5000, 5000, 5000)],
      req,
      policy(),
      { spentTodayMinor: 0, exclude: ["a"], afterFailure: true },
    );
    expect(r.chosen?.courierKey).toBe("b");
    expect(r.reason).toBe("alternative_after_failure");
  });
  it("says why nothing was chosen", () => {
    expect(selectProvider([], req, policy(), { spentTodayMinor: 0 }).reason).toBe(
      "none_serviceable",
    );
    expect(
      selectProvider([cand("a", 1, 1, 1, { serviceable: false })], req, policy(), {
        spentTodayMinor: 0,
      }).reason,
    ).toBe("none_serviceable");
    expect(
      selectProvider([cand("a", 90000, 1, 1)], req, policy({ max_delivery_fee_minor: 1000 }), {
        spentTodayMinor: 0,
      }).reason,
    ).toBe("policy_blocked");
  });
  it("approval and confirmation: auto dispatch is off by default, a high fee needs approval", () => {
    const list = [cand("a", 20000, 1000, 9000)];
    expect(selectProvider(list, req, policy(), { spentTodayMinor: 0 })).toMatchObject({
      requiresApproval: false,
      requiresConfirmation: true,
    });
    expect(
      selectProvider(list, req, policy({ auto_dispatch: true }), { spentTodayMinor: 0 }),
    ).toMatchObject({ requiresApproval: false, requiresConfirmation: false });
    expect(
      selectProvider(list, req, policy({ auto_dispatch: true, approval_above_fee_minor: 10000 }), {
        spentTodayMinor: 0,
      }),
    ).toMatchObject({ requiresApproval: true, requiresConfirmation: true });
  });
  it("reliability blends the starting trust with real history", () => {
    expect(blendReliability(8000, null, 0)).toBe(8000);
    expect(blendReliability(8000, 6000, 5)).toBe(7000);
    expect(blendReliability(8000, 6000, 50)).toBe(6000);
  });
});

const ctx = (over: Partial<RecoveryContext> = {}): RecoveryContext => ({
  attemptsMade: 1,
  maxAttempts: 2,
  supportsBookingLookup: false,
  supportsIdempotencyKey: false,
  allowAlternative: true,
  hasAlternative: true,
  ...over,
});

describe("booking recovery: a timeout is not a failure", () => {
  it("an uncertain outcome is never followed by a new booking or another provider", () => {
    for (const c of [
      ctx(),
      ctx({ supportsBookingLookup: true }),
      ctx({ supportsIdempotencyKey: true }),
      ctx({ attemptsMade: 5 }),
    ]) {
      const a = decideAfterBooking("uncertain", c).action;
      expect(["switch_provider", "retry_same_provider_new_attempt", "mark_booked"]).not.toContain(
        a,
      );
    }
  });
  it("asks the provider when it can answer, retries with the same reference when it recognises it, else a person decides", () => {
    expect(decideAfterBooking("uncertain", ctx({ supportsBookingLookup: true })).action).toBe(
      "lookup_booking",
    );
    expect(decideAfterBooking("uncertain", ctx({ supportsIdempotencyKey: true })).action).toBe(
      "retry_same_provider_same_reference",
    );
    expect(
      decideAfterBooking("uncertain", ctx({ supportsIdempotencyKey: true, attemptsMade: 2 }))
        .action,
    ).toBe("hold_for_person");
    expect(decideAfterBooking("uncertain", ctx()).action).toBe("hold_for_person");
  });
  it("definite outcomes", () => {
    expect(decideAfterBooking("confirmed", ctx()).action).toBe("mark_booked");
    expect(decideAfterBooking("not_accepted_retryable", ctx()).action).toBe(
      "retry_same_provider_new_attempt",
    );
    expect(decideAfterBooking("not_accepted_retryable", ctx({ attemptsMade: 2 })).action).toBe(
      "switch_provider",
    );
    expect(
      decideAfterBooking(
        "not_accepted_retryable",
        ctx({ attemptsMade: 2, allowAlternative: false }),
      ).action,
    ).toBe("hold_for_person");
    expect(decideAfterBooking("not_accepted_final", ctx()).action).toBe("switch_provider");
    expect(decideAfterBooking("not_accepted_final", ctx({ hasAlternative: false })).action).toBe(
      "hold_for_person",
    );
  });
  it("after a lookup: found means booked, failed stays uncertain, not found allows a new attempt", () => {
    expect(decideAfterLookup({ kind: "found", externalId: "x" }, ctx()).action).toBe("mark_booked");
    expect(decideAfterLookup({ kind: "failed" }, ctx()).action).toBe("hold_for_person");
    expect(decideAfterLookup({ kind: "not_found" }, ctx()).action).toBe(
      "retry_same_provider_new_attempt",
    );
    expect(decideAfterLookup({ kind: "not_found" }, ctx({ attemptsMade: 2 })).action).toBe(
      "switch_provider",
    );
  });
  it("attempt states only move forward", () => {
    expect(canMoveAttempt("sent", "uncertain")).toBe(true);
    expect(canMoveAttempt("uncertain", "reconciled_found")).toBe(true);
    expect(canMoveAttempt("uncertain", "confirmed")).toBe(false);
    expect(canMoveAttempt("confirmed", "failed")).toBe(false);
    expect(canMoveAttempt("failed", "sent")).toBe(false);
  });
  it("backoff grows and is capped", () => {
    expect([1, 2, 3].map(backoffMs)).toEqual([2000, 4000, 8000]);
    expect(backoffMs(30)).toBe(60000);
  });
  it("a quote is used once, before it expires, and only while it is the latest", () => {
    const future = new Date(NOW.getTime() + 60_000);
    expect(checkQuoteUsable({ status: "valid", expiresAt: future }, NOW)).toBe("usable");
    expect(checkQuoteUsable({ status: "valid", expiresAt: NOW }, NOW)).toBe("expired");
    expect(checkQuoteUsable({ status: "used", expiresAt: future }, NOW)).toBe("used");
    expect(checkQuoteUsable({ status: "superseded", expiresAt: future }, NOW)).toBe("superseded");
  });
});
