import { describe, expect, it } from "vitest";
import { labelOf, quoteLine, sumMinor } from "./quote.js";
import { CATALOG, mv } from "./fixtures.js";

const sugar = CATALOG[0]!;
const shirtL = CATALOG[3]!;
const soap = CATALOG[5]!;

describe("quoteLine", () => {
  it("prices from the variant row in integer minor units", () => {
    const r = quoteLine(CATALOG[2]!, 3);
    expect(r).toMatchObject({
      ok: true,
      line: { unitPriceMinor: 180000, lineTotalMinor: 540000, quantity: 3 },
    });
  });
  it("a quarter kilo step is exact and a wrong step is refused", () => {
    expect(quoteLine(sugar, 0.75)).toMatchObject({ ok: true, line: { lineTotalMinor: 15000 } });
    expect(quoteLine(sugar, 0.3)).toMatchObject({ ok: false, issue: "bad_step" });
  });
  it("below the minimum and a missing quantity are refused", () => {
    expect(quoteLine(sugar, 0.1)).toMatchObject({ ok: false, issue: "below_minimum" });
    expect(quoteLine(sugar, null)).toMatchObject({ ok: false, issue: "quantity_missing" });
    expect(quoteLine(sugar, 0)).toMatchObject({ ok: false, issue: "quantity_missing" });
  });
  it("more than the stock is out_of_stock with the number available; no stock row is unknown, not zero", () => {
    expect(quoteLine(shirtL, 1)).toMatchObject({ ok: false, issue: "out_of_stock", available: 0 });
    expect(quoteLine(CATALOG[2]!, 11)).toMatchObject({
      ok: false,
      issue: "out_of_stock",
      available: 10,
    });
    expect(quoteLine(soap, 1)).toMatchObject({
      ok: false,
      issue: "stock_unknown",
      available: null,
    });
  });
  it("half a minor unit rounds up", () => {
    const v = mv({
      variantId: "x",
      productName: "X",
      variantName: "X",
      priceMinor: 333,
      quantityStep: 0.5,
      minQuantity: 0.5,
    });
    expect(quoteLine(v, 0.5)).toMatchObject({ ok: true, line: { lineTotalMinor: 167 } });
  });
  it("sums and labels", () => {
    expect(sumMinor([{ lineTotalMinor: 100 }, { lineTotalMinor: 250 }])).toBe(350);
    expect(labelOf({ productName: "Soap", variantName: "soap" })).toBe("Soap");
    expect(labelOf({ productName: "Cotton Shirt", variantName: "Large" })).toBe(
      "Cotton Shirt Large",
    );
  });
});
