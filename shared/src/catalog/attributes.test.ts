import { describe, expect, it } from "vitest";
import { labelFor, normalizeAttributes, validateAttributes } from "./attributes.js";
import type { AttributeDef } from "./attributes.js";

const def = (
  key: string,
  level: "product" | "variant",
  value_type: AttributeDef["value_type"],
  required: boolean,
  constraints: AttributeDef["constraints"] = {},
): AttributeDef => ({
  key,
  level,
  value_type,
  required,
  constraints,
  labels: { en: key },
  position: 1,
});
const defs: AttributeDef[] = [
  def("brand", "product", "text", true, { max_length: 10 }),
  def("size", "variant", "enum", true, { options: ["S", "M"] }),
  def("storage_gb", "variant", "integer", false, { min: 1, max: 4096 }),
  def("weight_kg", "variant", "decimal", false, { min: 0, max: 50, decimals: 2 }),
  def("organic", "variant", "boolean", false),
  def("expires", "variant", "date", false),
];
const v = (values: Record<string, unknown>, strict = true) =>
  validateAttributes(defs, "variant", values, { strict });

describe("validateAttributes", () => {
  it("accepts a complete variant", () => {
    expect(
      v({ size: "M", storage_gb: 128, weight_kg: 1.25, organic: true, expires: "2026-12-31" }),
    ).toEqual([]);
  });
  it("refuses a key that is not defined at this level (a typo is never stored)", () => {
    expect(v({ size: "M", sise: "S" }).map((e) => e.path)).toEqual(["attributes.sise"]);
    expect(v({ size: "M", brand: "x" }).map((e) => e.path)).toEqual(["attributes.brand"]);
  });
  it("requires required attributes only when strict (a draft may be incomplete)", () => {
    expect(v({}, true).map((e) => e.path)).toEqual(["attributes.size"]);
    expect(v({}, false)).toEqual([]);
  });
  it("checks every value type", () => {
    expect(v({ size: "XL" })).toHaveLength(1);
    expect(v({ size: "M", storage_gb: 1.5 })).toHaveLength(1);
    expect(v({ size: "M", storage_gb: 0 })).toHaveLength(1);
    expect(v({ size: "M", storage_gb: 5000 })).toHaveLength(1);
    expect(v({ size: "M", weight_kg: 1.255 })).toHaveLength(1);
    expect(v({ size: "M", weight_kg: -1 })).toHaveLength(1);
    expect(v({ size: "M", organic: "yes" })).toHaveLength(1);
    expect(v({ size: "M", expires: "2026-02-30" })).toHaveLength(1);
    expect(v({ size: "M", expires: "tomorrow" })).toHaveLength(1);
  });
  it("checks text length and blank text", () => {
    const p = (values: Record<string, unknown>) =>
      validateAttributes(defs, "product", values, { strict: true });
    expect(p({ brand: "Nike" })).toEqual([]);
    expect(p({ brand: "   " })).toHaveLength(1);
    expect(p({ brand: "x".repeat(11) })).toHaveLength(1);
  });
  it("uses the given path prefix", () => {
    expect(
      validateAttributes(
        defs,
        "variant",
        { size: "Z" },
        { strict: false, pathPrefix: "variants.2.attributes" },
      )[0]?.path,
    ).toBe("variants.2.attributes.size");
  });
  it("a brand new category needs only definitions, no code", () => {
    const furniture: AttributeDef[] = [
      def("wood", "variant", "enum", true, { options: ["oak", "pine"] }),
      def("assembly_required", "variant", "boolean", false),
    ];
    expect(
      validateAttributes(
        furniture,
        "variant",
        { wood: "oak", assembly_required: false },
        { strict: true },
      ),
    ).toEqual([]);
    expect(
      validateAttributes(furniture, "variant", { wood: "teak" }, { strict: true }),
    ).toHaveLength(1);
  });
});

describe("normalizeAttributes and labelFor", () => {
  it("trims text and keeps numbers and booleans", () => {
    expect(normalizeAttributes({ a: "  x ", b: 2, c: false })).toEqual({ a: "x", b: 2, c: false });
  });
  it("falls back to English, then to the key", () => {
    expect(labelFor({ en: "Size", ur: "سائز" }, "ur", "size")).toBe("سائز");
    expect(labelFor({ en: "Size" }, "ur", "size")).toBe("Size");
    expect(labelFor({}, "ur", "size")).toBe("size");
  });
});
