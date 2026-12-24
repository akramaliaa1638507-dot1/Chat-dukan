import { describe, expect, it } from "vitest";
import {
  claimFromReading,
  confidenceBand,
  normalizeCurrency,
  normalizeReference,
  parseReceiptTime,
  readStoredPayment,
} from "./proof.js";

// Phase 105: the pure helpers that turn a picture's reading into the facts of the layered checks.
const KHI = "Asia/Karachi";
const iso = (d: Date | null) => (d === null ? null : d.toISOString());

describe("parseReceiptTime", () => {
  it("reads local time in the shop's zone: Karachi is UTC+5", () => {
    expect(iso(parseReceiptTime("2026-12-06 15:45", KHI))).toBe("2026-12-06T10:45:00.000Z");
    expect(iso(parseReceiptTime("2026-12-06T15:45:10", KHI))).toBe("2026-12-06T10:45:10.000Z");
    expect(iso(parseReceiptTime("06 Dec 2026 03:45 PM", KHI))).toBe("2026-12-06T10:45:00.000Z");
    expect(iso(parseReceiptTime("Dec 6, 2026 15:45", KHI))).toBe("2026-12-06T10:45:00.000Z");
    expect(iso(parseReceiptTime("12 December 2026 12:05 AM", KHI))).toBe(
      "2026-12-11T19:05:00.000Z",
    );
  });
  it("honours an explicit offset and does not apply the zone twice", () => {
    expect(iso(parseReceiptTime("2026-12-06T15:45:10+05:00", "America/New_York"))).toBe(
      "2026-12-06T10:45:10.000Z",
    );
    expect(iso(parseReceiptTime("2026-12-06 10:45Z", KHI))).toBe("2026-12-06T10:45:00.000Z");
  });
  it("gives null for anything it does not understand or that cannot exist", () => {
    for (const t of [
      "yesterday",
      "12:00 PM 6th Dec",
      "2026-02-31 10:00",
      "06 Dec 2026 13:45 PM",
      "06 Foo 2026 10:00",
      "2026-12-06 25:00",
      "",
      null,
      undefined,
    ])
      expect(parseReceiptTime(t, KHI), String(t)).toBeNull();
  });
  it("an unknown zone gives null, never a guess", () => {
    expect(parseReceiptTime("2026-12-06 15:45", "Not/AZone")).toBeNull();
  });
});

describe("normalizeReference and normalizeCurrency", () => {
  it("keeps a plain transaction id, removes spaces inside it, refuses everything else", () => {
    expect(normalizeReference("TXN 123 456")).toBe("TXN123456");
    expect(normalizeReference("a.b_c-9")).toBe("a.b_c-9");
    expect(normalizeReference("")).toBeNull();
    expect(normalizeReference(null)).toBeNull();
    expect(normalizeReference(undefined)).toBeNull();
    expect(normalizeReference("Ali Khan paid")).toBeNull();
    expect(normalizeReference("abcdefgh")).toBeNull();
    expect(normalizeReference("ab")).toBeNull();
    expect(normalizeReference("a b#c")).toBeNull();
    expect(normalizeReference("x".repeat(65))).toBeNull();
  });
  it("a currency is three letters, else null", () => {
    expect(normalizeCurrency(" pkr ")).toBe("PKR");
    for (const t of ["Rs", "Rs.", "₨", "PKRS", "", null, undefined])
      expect(normalizeCurrency(t as string | null | undefined)).toBeNull();
  });
});

describe("confidenceBand", () => {
  it("not legible or under 600 is low; 600 to 849 medium; 850 and up high", () => {
    expect(confidenceBand(950, false)).toBe("low");
    expect(confidenceBand(599, true)).toBe("low");
    expect(confidenceBand(600, true)).toBe("medium");
    expect(confidenceBand(849, true)).toBe("medium");
    expect(confidenceBand(850, true)).toBe("high");
    expect(confidenceBand(Number.NaN, true)).toBe("low");
  });
});

describe("readStoredPayment and claimFromReading", () => {
  const stored = {
    kind: "payment_screenshot",
    confidence_milli: 900,
    legible: true,
    summary: "x",
    needs_merchant: true,
    amount_minor: 5300,
    payment: {
      amount_text: "Rs 53.00",
      currency: "PKR",
      transaction_id: "TXN 998877",
      paid_at_text: "2026-12-06 15:45",
      sender_text: "A",
      receiver_text: "B",
      channel_text: "easypaisa",
    },
  };
  it("turns a stored reading into a claim in the shop's zone; the sender is never matched", () => {
    const r = readStoredPayment(stored);
    expect(r).not.toBeNull();
    expect(claimFromReading(r!, KHI)).toEqual({
      claimedAmountMinor: 5300,
      claimedCurrency: "PKR",
      transactionId: "TXN998877",
      paidAt: new Date("2026-12-06T10:45:00.000Z"),
      senderMatches: null,
      extractionConfidence: "high",
    });
  });
  it("a picture that is not a payment screenshot gives no claim", () => {
    expect(
      claimFromReading(readStoredPayment({ ...stored, kind: "product_photo" })!, KHI),
    ).toBeNull();
  });
  it("odd fields become null, so the checks flag them; an amount must be a whole safe number", () => {
    const r = readStoredPayment({
      ...stored,
      amount_minor: 53.5,
      payment: { currency: 5, transaction_id: null, paid_at_text: "soon" },
    })!;
    expect(claimFromReading(r, KHI)).toMatchObject({
      claimedAmountMinor: null,
      claimedCurrency: null,
      transactionId: null,
      paidAt: null,
    });
    expect(readStoredPayment({ ...stored, amount_minor: -1 })!.amount_minor).toBeNull();
  });
  it("something that is not a reading gives null", () => {
    for (const v of [null, undefined, "text", 5, [], {}, { kind: 3 }])
      expect(readStoredPayment(v)).toBeNull();
  });
});
