import { describe, expect, it } from "vitest";
import type { ImportRow } from "../schemas/catalog-import.js";
import type { AttributeDef } from "./attributes.js";
import {
  cellToText,
  chunkImportRows,
  normalizeHeader,
  parseCsv,
  productKey,
  readTable,
  templateHeader,
  toCsvLine,
} from "./import-file.js";

// Written under the owner's testing policy (phase 14): NOT run. They state what the helpers must do.
const defs: AttributeDef[] = [
  {
    key: "size",
    level: "variant",
    value_type: "enum",
    labels: { en: "Size" },
    required: true,
    constraints: { options: ["S", "M"] },
    position: 1,
  },
];

describe("parseCsv", () => {
  it("reads plain records", () => {
    expect(parseCsv("a,b\n1,2\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(parseCsv("a,b\n1,2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(parseCsv("")).toEqual([]);
  });
  it("handles quotes, doubled quotes and a line break inside quotes", () => {
    expect(parseCsv('a,"b,c"\n"x ""y""",z')).toEqual([
      ["a", "b,c"],
      ['x "y"', "z"],
    ]);
    expect(parseCsv('a,b\n"line1\nline2",x')).toEqual([
      ["a", "b"],
      ["line1\nline2", "x"],
    ]);
  });
  it("handles a BOM, CRLF and the semicolon or tab delimiter", () => {
    expect(parseCsv("\uFEFFa;b\r\n1;2\r\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(parseCsv("a\tb\n1\t2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });
  it("keeps a quote in the middle of a field as text and empty cells as empty text", () => {
    expect(parseCsv('ab"c,d\n,')).toEqual([
      ['ab"c', "d"],
      ["", ""],
    ]);
  });
});

describe("headers and cells", () => {
  it("normalizes headers and maps friendly names to the fixed columns", () => {
    expect(normalizeHeader("Product Name")).toBe("product_name");
    expect(normalizeHeader("NAME")).toBe("product_name");
    expect(normalizeHeader(" SKU ")).toBe("sku");
    expect(normalizeHeader("\uFEFFprice")).toBe("price");
    expect(normalizeHeader("Min")).toBe("min_quantity");
    expect(normalizeHeader("Storage GB")).toBe("storage_gb");
    expect(normalizeHeader("  ")).toBeNull();
  });
  it("turns every kind of cell into text", () => {
    expect(cellToText(5)).toBe("5");
    expect(cellToText("  x ")).toBe("x");
    expect(cellToText(true)).toBe("true");
    expect(cellToText(null)).toBe("");
    expect(cellToText(new Date("2026-11-08T10:00:00Z"))).toBe("2026-11-08");
    expect(cellToText(Number.NaN)).toBe("");
  });
  it("builds a template header and CSV lines with quoting", () => {
    expect(templateHeader(defs)).toEqual([
      "product_name",
      "description",
      "variant_name",
      "sku",
      "price",
      "unit",
      "quantity_step",
      "min_quantity",
      "size",
    ]);
    expect(toCsvLine(["a", "b,c", 'd"e'])).toBe('a,"b,c","d""e"');
  });
});

describe("readTable", () => {
  it("keeps the record number of each row, skips empty records and ignores unknown columns in the rows", () => {
    const t = readTable(
      [
        ["Product Name", "Variant", "Price", "Size"],
        ["Shirt", "M", "1000", "M"],
        ["", "", "", ""],
        ["Shirt", "S", "1100", "S"],
      ],
      defs,
    );
    expect(t.problems).toEqual([]);
    expect(t.rows.map((r) => r.row)).toEqual([2, 4]);
    expect(t.rows[0]?.cells).toEqual({
      product_name: "Shirt",
      variant_name: "M",
      price: "1000",
      size: "M",
    });
    expect(t.skippedEmpty).toBe(1);
  });
  it("reports unknown, duplicate, empty-with-data and missing required columns", () => {
    const t = readTable(
      [
        ["Product", "Price", "Price", "Colour", ""],
        ["a", "1", "2", "red", "stray"],
      ],
      defs,
    );
    const codes = t.problems.map((p) => `${p.code}:${p.column}`);
    expect(codes).toContain("duplicate_column:price");
    expect(codes).toContain("unknown_column:colour");
    expect(codes).toContain("empty_header:#5");
    const missing = readTable([["Variant"], ["a"]], defs).problems.map((p) => p.column);
    expect(missing).toEqual(expect.arrayContaining(["product_name", "price"]));
  });
  it("stops at the file row limit", () => {
    const table: string[][] = [["product_name", "price"]];
    for (let i = 0; i < 5001; i += 1) table.push([`p${i}`, "1"]);
    const t = readTable(table, defs);
    expect(t.rows).toHaveLength(5000);
    expect(t.tooManyRows).toBe(true);
  });
});

describe("chunking keeps a product in one batch", () => {
  const row = (n: number, name: string): ImportRow => ({
    row: n,
    cells: { product_name: name, price: "1" },
  });
  it("groups rows of the same product (any spelling of the name) next to each other, in order of first appearance", () => {
    const batches = chunkImportRows([row(2, "A"), row(3, "B"), row(4, " a ")], { maxRows: 10 });
    expect(batches).toHaveLength(1);
    expect(batches[0]?.map((r) => r.row)).toEqual([2, 4, 3]);
  });
  it("never splits a product across batches", () => {
    const batches = chunkImportRows([row(2, "A"), row(3, "A"), row(4, "B")], { maxRows: 2 });
    expect(batches.map((b) => b.map((r) => r.row))).toEqual([[2, 3], [4]]);
  });
  it("splits by size too, and gives a row without a name its own group", () => {
    expect(chunkImportRows([row(2, "A"), row(3, "B")], { maxRows: 10, maxBytes: 10 })).toHaveLength(
      2,
    );
    expect(productKey({}, 5)).not.toBe(productKey({}, 6));
    expect(productKey({ product_name: "Shirt  Red" }, 2)).toBe(
      productKey({ product_name: " shirt red" }, 9),
    );
  });
});
