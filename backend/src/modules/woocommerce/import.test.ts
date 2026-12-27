import { describe, expect, it } from "vitest";
import { parseWooKeys, wooStock } from "./import.js";

describe("woocommerce import helpers", () => {
  it("counts only stock the store counts itself", () => {
    const stock = wooStock([
      { id: 1, manage_stock: true, stock_quantity: 4 },
      { id: 2, manage_stock: false, stock_quantity: 9 },
      { id: 3, manage_stock: "parent", stock_quantity: 9 },
    ]);
    expect([...stock]).toEqual([["1", 4]]);
  });
  it("refuses stored keys of another shape", () => {
    expect(parseWooKeys('{"consumer_key":"a","consumer_secret":"b"}')).toEqual({ consumerKey: "a", consumerSecret: "b" });
    expect(parseWooKeys("x")).toBeNull();
    expect(parseWooKeys("null")).toBeNull();
  });
});
