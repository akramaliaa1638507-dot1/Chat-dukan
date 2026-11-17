import { describe, expect, it } from "vitest";
import type { Variant } from "../schemas/catalog.js";
import type { AttributeDef } from "./attributes.js";
import {
  attributesFromTexts,
  emptyVariantDraft,
  parseQuantityText,
  priceRangeText,
  productDraftToRequest,
  variantDraftToInput,
  variantDraftToPatch,
  variantToDraft,
} from "./form.js";

const defs: AttributeDef[] = [
  {
    key: "brand",
    level: "product",
    value_type: "text",
    labels: { en: "Brand" },
    required: false,
    constraints: {},
    position: 1,
  },
  {
    key: "storage_gb",
    level: "variant",
    value_type: "integer",
    labels: { en: "Storage" },
    required: true,
    constraints: {},
    position: 1,
  },
  {
    key: "organic",
    level: "variant",
    value_type: "boolean",
    labels: { en: "Organic" },
    required: false,
    constraints: {},
    position: 2,
  },
];
const draft = () => ({
  ...emptyVariantDraft("piece"),
  name: "128 GB",
  priceText: "65000",
  attributes: { storage_gb: "128" },
});

describe("quantity text", () => {
  it("reads up to four decimals, greater than zero", () => {
    expect(parseQuantityText("0.25")).toBe(0.25);
    expect(parseQuantityText(" 2 ")).toBe(2);
    expect(parseQuantityText("0")).toBeNull();
    expect(parseQuantityText("0.12345")).toBeNull();
    expect(parseQuantityText("-1")).toBeNull();
    expect(parseQuantityText("1,5")).toBeNull();
  });
});

describe("attribute texts", () => {
  it("converts by type, leaves empty boxes out, names the broken field", () => {
    expect(attributesFromTexts(defs, "variant", { storage_gb: "128", organic: "true" })).toEqual({
      ok: true,
      value: { storage_gb: 128, organic: true },
    });
    expect(attributesFromTexts(defs, "variant", { storage_gb: "" })).toEqual({
      ok: true,
      value: {},
    });
    expect(attributesFromTexts(defs, "variant", { storage_gb: "12.5" })).toEqual({
      ok: false,
      field: "attributes.storage_gb",
    });
    expect(attributesFromTexts(defs, "variant", { organic: "maybe" })).toEqual({
      ok: false,
      field: "attributes.organic",
    });
    expect(attributesFromTexts(defs, "variant", { brand: "ignored here" })).toEqual({
      ok: true,
      value: {},
    });
  });
});

describe("variant draft", () => {
  it("builds a request: price in minor units of the shop currency", () => {
    const r = variantDraftToInput(draft(), defs, "PKR");
    expect(r).toEqual({
      ok: true,
      value: {
        name: "128 GB",
        price_minor: 6500000,
        unit_code: "piece",
        quantity_step: 1,
        min_quantity: 1,
        attributes: { storage_gb: 128 },
      },
    });
  });
  it("marks the first broken field", () => {
    expect(variantDraftToInput({ ...draft(), name: " " }, defs, "PKR")).toEqual({
      ok: false,
      field: "name",
    });
    expect(variantDraftToInput({ ...draft(), priceText: "12.345" }, defs, "PKR")).toEqual({
      ok: false,
      field: "price",
    });
    expect(variantDraftToInput({ ...draft(), stepText: "x" }, defs, "PKR")).toEqual({
      ok: false,
      field: "quantity_step",
    });
  });
  it("a patch holds only what changed, null when nothing did", () => {
    const saved: Variant = {
      id: "a",
      product_id: "b",
      name: "128 GB",
      sku: null,
      price_minor: 6500000,
      currency: "PKR",
      unit_code: "piece",
      quantity_step: 1,
      min_quantity: 1,
      tracking: "serial",
      attributes: { storage_gb: 128 },
      status: "active",
      position: 0,
    };
    expect(variantDraftToPatch(variantToDraft(saved), saved, defs, "PKR")).toEqual({
      ok: true,
      value: null,
    });
    expect(
      variantDraftToPatch({ ...variantToDraft(saved), priceText: "64000" }, saved, defs, "PKR"),
    ).toEqual({ ok: true, value: { price_minor: 6400000 } });
    expect(
      variantDraftToPatch({ ...variantToDraft(saved), sku: "S-1" }, saved, defs, "PKR"),
    ).toEqual({ ok: true, value: { sku: "S-1" } });
  });
});

describe("product draft", () => {
  it("builds a create request, and names the variant that is wrong", () => {
    const d = {
      name: " Phone ",
      description: "",
      categoryKey: "mobile_phones",
      status: "active" as const,
      attributes: { brand: "Samsung" },
      variants: [draft()],
    };
    const r = productDraftToRequest(d, defs, "PKR");
    expect(r.ok && r.value.name).toBe("Phone");
    expect(r.ok && r.value.attributes).toEqual({ brand: "Samsung" });
    expect(
      productDraftToRequest(
        { ...d, variants: [draft(), { ...draft(), priceText: "" }] },
        defs,
        "PKR",
      ),
    ).toEqual({ ok: false, field: "variants.1.price" });
  });
});

describe("price range text", () => {
  it("shows one price or a range, nothing without active variants", () => {
    expect(
      priceRangeText({ price_min_minor: null, price_max_minor: null, currency: "PKR" }, "en"),
    ).toBe("");
    expect(
      priceRangeText({ price_min_minor: 100000, price_max_minor: 100000, currency: "PKR" }, "en"),
    ).toContain("1,000");
    expect(
      priceRangeText({ price_min_minor: 100000, price_max_minor: 300000, currency: "PKR" }, "en"),
    ).toContain(" - ");
  });
});
