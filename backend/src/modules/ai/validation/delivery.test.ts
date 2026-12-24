import { describe, expect, it } from "vitest";
import { availablePayments, checkDelivery, cityKey } from "./delivery.js";
import type { DeliveryFacts } from "./delivery.js";

const facts = (over: Partial<DeliveryFacts> = {}): DeliveryFacts => ({
  methods: ["couriers"],
  coverage: [{ courierKey: "c1", city: "karachi", codSupported: true }],
  codAllowed: true,
  ...over,
});

describe("checkDelivery", () => {
  it("a courier that serves the city covers it, with cash on delivery when the courier supports it", () => {
    expect(checkDelivery("  Karachi. ", facts())).toEqual({
      covered: true,
      via: ["couriers"],
      codPossible: true,
    });
  });
  it("a courier that serves the whole country (city null) covers every city", () => {
    expect(
      checkDelivery(
        "Quetta",
        facts({ coverage: [{ courierKey: "c1", city: null, codSupported: false }] }),
      ),
    ).toEqual({ covered: true, via: ["couriers"], codPossible: false });
  });
  it("a city nobody serves is not covered", () => {
    expect(checkDelivery("Gwadar", facts())).toEqual({
      covered: false,
      via: [],
      codPossible: false,
    });
  });
  it("own riders cover every city and collect cash", () => {
    expect(checkDelivery("Gwadar", facts({ methods: ["own_riders"], coverage: [] }))).toEqual({
      covered: true,
      via: ["own_riders"],
      codPossible: true,
    });
  });
  it("both methods list both ways and cash is possible if either handles it", () => {
    const r = checkDelivery(
      "Karachi",
      facts({
        methods: ["own_riders", "couriers"],
        coverage: [{ courierKey: "c1", city: "karachi", codSupported: false }],
      }),
    );
    expect(r).toEqual({ covered: true, via: ["own_riders", "couriers"], codPossible: true });
  });
  it("the shop policy can forbid cash on delivery everywhere", () => {
    expect(checkDelivery("Karachi", facts({ codAllowed: false })).codPossible).toBe(false);
  });
  it("the city is compared the way the courier code stores it", () => {
    expect(cityKey("  KARACHI. ")).toBe("karachi");
  });
});

describe("availablePayments", () => {
  it("cash on delivery only when covered and possible", () => {
    expect(availablePayments({ covered: true, via: ["couriers"], codPossible: true })).toEqual([
      "cash_on_delivery",
    ]);
    expect(availablePayments({ covered: true, via: ["couriers"], codPossible: false })).toEqual([]);
    expect(availablePayments({ covered: false, via: [], codPossible: true })).toEqual([]);
  });
});
