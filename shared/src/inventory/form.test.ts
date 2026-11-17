import { describe, expect, it } from "vitest";
import { emptyStockDraft, parseStockText, reasonForMode, stockDraftToRequest } from "./form.js";

const item = { variant_id: "00000000-0000-4000-8000-000000000001" };
const KEY = "20000000-0000-4000-8000-000000000001";

describe("parseStockText", () => {
  it("accepts whole numbers and up to four decimals, zero included", () => {
    expect(parseStockText("12")).toBe(12);
    expect(parseStockText(" 2.25 ")).toBe(2.25);
    expect(parseStockText("0")).toBe(0);
    expect(parseStockText("0.0001")).toBe(0.0001);
  });
  it("refuses everything else", () => {
    for (const t of ["", "-1", "1,5", "1.00001", "abc", "1e3", ".5", "1.", "1 2"])
      expect(parseStockText(t), t).toBeNull();
  });
});

describe("stockDraftToRequest", () => {
  it("add means a positive change and a restock", () => {
    const r = stockDraftToRequest(item, { ...emptyStockDraft(), quantityText: "5" }, KEY);
    expect(r).toEqual({
      ok: true,
      value: {
        variant_id: item.variant_id,
        idempotency_key: KEY,
        reason: "restock",
        change: { mode: "change", delta: 5 },
      },
    });
  });
  it("remove means a negative change and an adjustment", () => {
    const r = stockDraftToRequest(
      item,
      { mode: "remove", quantityText: "3", reason: "adjustment", note: "  broken  " },
      KEY,
    );
    expect(r).toEqual({
      ok: true,
      value: {
        variant_id: item.variant_id,
        idempotency_key: KEY,
        reason: "adjustment",
        note: "broken",
        change: { mode: "change", delta: -3 },
      },
    });
  });
  it("set takes zero (an empty shelf), add and remove do not", () => {
    expect(
      stockDraftToRequest(
        item,
        { mode: "set", quantityText: "0", reason: "adjustment", note: "" },
        KEY,
      ).ok,
    ).toBe(true);
    expect(stockDraftToRequest(item, { ...emptyStockDraft(), quantityText: "0" }, KEY)).toEqual({
      ok: false,
      field: "quantity",
    });
    expect(
      stockDraftToRequest(
        item,
        { mode: "remove", quantityText: "0", reason: "adjustment", note: "" },
        KEY,
      ),
    ).toEqual({ ok: false, field: "quantity" });
  });
  it("a bad number is a field error, not a request", () => {
    expect(stockDraftToRequest(item, { ...emptyStockDraft(), quantityText: "x" }, KEY)).toEqual({
      ok: false,
      field: "quantity",
    });
  });
  it("the reason follows the mode", () => {
    expect(reasonForMode("add")).toBe("restock");
    expect(reasonForMode("set")).toBe("adjustment");
    expect(reasonForMode("remove")).toBe("adjustment");
  });
});
