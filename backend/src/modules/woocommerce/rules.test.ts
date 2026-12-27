import { describe, expect, it } from "vitest";
import { mapWooProduct, normalizeStoreUrl } from "./rules.js";

describe("store address", () => {
  it("accepts a public https store, also in a folder", () => {
    expect(normalizeStoreUrl("Shop.Example.com/")).toBe("https://shop.example.com");
    expect(normalizeStoreUrl("https://example.com/store/")).toBe("https://example.com/store");
  });
  it("refuses what could reach inside our network or leak a secret", () => {
    for (const bad of ["http://example.com", "https://127.0.0.1", "https://2130706433", "https://[::1]", "https://localhost", "https://db.internal", "https://a:b@example.com", "https://example.com:8080", "https://example.com/?x=1"]) {
      expect(normalizeStoreUrl(bad)).toBeNull();
    }
  });
});

const base = { id: 10, name: "Shirt", status: "publish", type: "simple", price: "500", sku: "S1", date_modified_gmt: "2026-12-26T10:00:00" };

describe("woocommerce product", () => {
  it("maps a simple product with UTC time", () => {
    const r = mapWooProduct(base, [], "PKR");
    expect(r).toMatchObject({ ok: true, product: { externalId: "10", status: "active", variants: [{ externalId: "10", priceMinor: 50000 }] } });
  });
  it("maps variations and names them by their options", () => {
    const r = mapWooProduct({ ...base, type: "variable" }, [{ id: 11, price: "500", sku: "", attributes: [{ option: "Red" }, { option: "L" }] }], "PKR");
    expect(r).toMatchObject({ ok: true, product: { variants: [{ externalId: "11", name: "Red / L", sku: null }] } });
  });
  it("refuses what it cannot sell", () => {
    expect(mapWooProduct({ ...base, price: "" }, [], "PKR")).toEqual({ ok: false, error: "no_sellable_variant" });
    expect(mapWooProduct({ ...base, type: "grouped" }, [], "PKR")).toEqual({ ok: false, error: "unsupported_type" });
  });
});
