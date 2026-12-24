import { describe, expect, it } from "vitest";
import {
  MAX_LINE_QUANTITY,
  MAX_ORDER_LINES,
  MAX_ORDER_TOTAL_MINOR,
  confirmationPath,
  orderModeOf,
  priceOrder,
  pricesChanged,
} from "./pricing.js";
import type { PricedVariant } from "./pricing.js";

// Phase 100: the pricing of an order, pure.
const v = (id: string, price: number, over: Partial<PricedVariant> = {}): PricedVariant => ({
  id,
  productName: `P-${id}`,
  variantName: `V-${id}`,
  sku: `SKU-${id}`,
  unitPriceMinor: price,
  attributes: {},
  minQuantity: 1,
  quantityStep: 1,
  sellable: true,
  ...over,
});
const catalog = new Map(
  [v("a", 2500), v("b", 100), v("old", 50, { sellable: false })].map((x) => [x.id, x] as const),
);
const none = { discountMinor: 0, deliveryFeeMinor: 0, taxMinor: 0 };

describe("priceOrder", () => {
  it("prices from the catalog, never from the request, and adds up", () => {
    const r = priceOrder(
      [
        { variantId: "a", quantity: 2 },
        { variantId: "b", quantity: 3 },
      ],
      catalog,
      { discountMinor: 100, deliveryFeeMinor: 200, taxMinor: 0 },
    );
    expect(r).toMatchObject({
      ok: true,
      totals: {
        subtotalMinor: 5300,
        discountMinor: 100,
        deliveryFeeMinor: 200,
        taxMinor: 0,
        totalMinor: 5400,
      },
    });
    if (r.ok)
      expect(r.lines[0]).toMatchObject({
        variantId: "a",
        unitPriceMinor: 2500,
        quantity: 2,
        lineTotalMinor: 5000,
        productName: "P-a",
        sku: "SKU-a",
      });
  });
  it("the total always equals subtotal - discount + fee + tax (the database check)", () => {
    for (const [d, f, t] of [
      [0, 0, 0],
      [10, 20, 30],
      [5300, 0, 0],
      [0, 999, 1],
    ]) {
      const r = priceOrder(
        [
          { variantId: "a", quantity: 2 },
          { variantId: "b", quantity: 3 },
        ],
        catalog,
        { discountMinor: d!, deliveryFeeMinor: f!, taxMinor: t! },
      );
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.totals.totalMinor).toBe(r.totals.subtotalMinor - d! + f! + t!);
    }
  });
  it("an empty order and too many lines are refused at once", () => {
    expect(priceOrder([], catalog, none)).toEqual({ ok: false, issues: [{ code: "empty_order" }] });
    const many = Array.from({ length: MAX_ORDER_LINES + 1 }, (_x, i) => ({
      variantId: `x${i}`,
      quantity: 1,
    }));
    expect(priceOrder(many, catalog, none)).toEqual({
      ok: false,
      issues: [{ code: "too_many_lines" }],
    });
  });
  it("reports every problem together, each with its variant", () => {
    const r = priceOrder(
      [
        { variantId: "a", quantity: 0 },
        { variantId: "zzz", quantity: 1 },
        { variantId: "old", quantity: 1 },
        { variantId: "b", quantity: 1 },
        { variantId: "b", quantity: 1 },
      ],
      catalog,
      none,
    );
    expect(r).toEqual({
      ok: false,
      issues: [
        { code: "bad_quantity", variantId: "a" },
        { code: "unknown_variant", variantId: "zzz" },
        { code: "not_sellable", variantId: "old" },
        { code: "duplicate_variant", variantId: "b" },
      ],
    });
  });
  it("quantities must be whole numbers from 1 to the limit", () => {
    for (const q of [0, -1, 1.5, Number.NaN, MAX_LINE_QUANTITY + 1, Number.MAX_SAFE_INTEGER + 2])
      expect(priceOrder([{ variantId: "a", quantity: q }], catalog, none), String(q)).toMatchObject(
        { ok: false },
      );
    expect(
      priceOrder([{ variantId: "b", quantity: MAX_LINE_QUANTITY }], catalog, none),
    ).toMatchObject({ ok: true });
  });
  it("the catalog's minimum and step are rules: a pack of 5 sold from 10 units", () => {
    const packs = new Map(
      [v("pack", 100, { minQuantity: 10, quantityStep: 5 })].map((x) => [x.id, x] as const),
    );
    expect(priceOrder([{ variantId: "pack", quantity: 10 }], packs, none)).toMatchObject({
      ok: true,
    });
    expect(priceOrder([{ variantId: "pack", quantity: 15 }], packs, none)).toMatchObject({
      ok: true,
    });
    for (const q of [5, 11, 12])
      expect(priceOrder([{ variantId: "pack", quantity: q }], packs, none), String(q)).toEqual({
        ok: false,
        issues: [{ code: "bad_quantity", variantId: "pack" }],
      });
    const odd = new Map([v("odd", 100, { quantityStep: 0 })].map((x) => [x.id, x] as const));
    expect(priceOrder([{ variantId: "odd", quantity: 1 }], odd, none)).toMatchObject({ ok: false });
  });
  it("discount, fee and tax must be whole non-negative numbers, and the discount cannot exceed the subtotal", () => {
    for (const bad of [{ discountMinor: -1 }, { deliveryFeeMinor: 1.5 }, { taxMinor: Number.NaN }])
      expect(priceOrder([{ variantId: "a", quantity: 1 }], catalog, { ...none, ...bad })).toEqual({
        ok: false,
        issues: [{ code: "bad_adjustment" }],
      });
    expect(
      priceOrder([{ variantId: "a", quantity: 1 }], catalog, { ...none, discountMinor: 2501 }),
    ).toEqual({ ok: false, issues: [{ code: "discount_exceeds_subtotal" }] });
    expect(
      priceOrder([{ variantId: "a", quantity: 1 }], catalog, { ...none, discountMinor: 2500 }),
    ).toMatchObject({ ok: true, totals: { totalMinor: 0 } });
  });
  it("amounts that are too large are refused, not rounded", () => {
    const big = new Map([v("big", 1_000_000_000)].map((x) => [x.id, x] as const));
    expect(priceOrder([{ variantId: "big", quantity: 1000 }], big, none)).toMatchObject({
      ok: true,
    });
    expect(priceOrder([{ variantId: "big", quantity: 1001 }], big, none)).toEqual({
      ok: false,
      issues: [{ code: "amount_too_large", variantId: "big" }],
    });
    expect(
      priceOrder([{ variantId: "big", quantity: 1000 }], big, { ...none, deliveryFeeMinor: 1 }),
    ).toEqual({ ok: false, issues: [{ code: "amount_too_large" }] });
    expect(MAX_ORDER_TOTAL_MINOR).toBe(1_000_000_000_000);
  });
  it("is pure: the same input gives the same answer and the catalog is not changed", () => {
    const before = JSON.stringify([...catalog]);
    const a = priceOrder([{ variantId: "a", quantity: 1 }], catalog, none);
    expect(priceOrder([{ variantId: "a", quantity: 1 }], catalog, none)).toEqual(a);
    expect(JSON.stringify([...catalog])).toBe(before);
  });
});

describe("confirmationPath and orderModeOf", () => {
  it("maps the setting word to the state machine word; anything else is approval", () => {
    expect(orderModeOf("automatic")).toBe("auto");
    for (const w of ["approval", "auto", "", "AUTOMATIC"]) expect(orderModeOf(w)).toBe("approval");
  });
  it("automatic and within the limit goes straight to accepted; the limit itself is within", () => {
    expect(confirmationPath("automatic", 10_000, 10_000)).toBe("accepted");
    expect(confirmationPath("automatic", 10_001, 10_000)).toBe("awaiting_approval");
  });
  it("approval mode, no limit and odd figures go to the merchant", () => {
    expect(confirmationPath("approval", 1, 10_000)).toBe("awaiting_approval");
    expect(confirmationPath("automatic", 1, null)).toBe("awaiting_approval");
    expect(confirmationPath("automatic", -1, 10)).toBe("awaiting_approval");
    expect(confirmationPath("automatic", 1.5, 10)).toBe("awaiting_approval");
  });
});

describe("pricesChanged", () => {
  const after = (price: number, qty = 1) => {
    const r = priceOrder(
      [{ variantId: "a", quantity: qty }],
      new Map([v("a", price)].map((x) => [x.id, x] as const)),
      none,
    );
    if (!r.ok) throw new Error("test setup");
    return r;
  };
  it("false when lines and total are the same; true when a price, a quantity or the number of lines differ", () => {
    const before = {
      lines: [{ variantId: "a", unitPriceMinor: 100, quantity: 1 }],
      totalMinor: 100,
    };
    expect(pricesChanged(before, after(100))).toBe(false);
    expect(pricesChanged(before, after(120))).toBe(true);
    expect(pricesChanged(before, after(100, 2))).toBe(true);
    expect(pricesChanged({ ...before, lines: [] }, after(100))).toBe(true);
  });
});
