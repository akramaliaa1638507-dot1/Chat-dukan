import { IMPORT_COLUMNS, IMPORT_LIMITS } from "../schemas/catalog-import.js";
import type { ImportRow } from "../schemas/catalog-import.js";
import type { AttributeDef } from "./attributes.js";

/**
 * Reading a spreadsheet for the import (phase 14). Pure functions, no file or browser API, so web code and tests share them.
 * The browser turns a CSV text (parseCsv) or an Excel sheet (a library) into a table of cells; everything after that is here.
 */

const ALIASES: Record<string, string> = {
  name: "product_name",
  product: "product_name",
  title: "product_name",
  variant: "variant_name",
  option: "variant_name",
  unit_code: "unit",
  step: "quantity_step",
  min: "min_quantity",
  minimum: "min_quantity",
};

/** "  Product Name " becomes product_name. Empty text gives null. Friendly English names map to the fixed columns. */
export function normalizeHeader(text: string): string | null {
  const key = text
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (key === "") return null;
  return ALIASES[key] ?? key;
}

/** Comma, semicolon or tab: whichever appears most in the first record outside quotes. Default comma. */
function detectDelimiter(text: string): string {
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  let inQuotes = false;
  for (const c of text) {
    if (c === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (c === "\n" || c === "\r")) break;
    else if (!inQuotes && c in counts) counts[c] = (counts[c] ?? 0) + 1;
  }
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return best && best[1] > 0 ? best[0] : ",";
}

/** RFC 4180 style: quotes, doubled quotes, line breaks inside quotes, CRLF, a leading BOM. Returns records of text cells. */
export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const delimiter = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  const pushField = () => {
    row.push(field);
    field = "";
  };
  const pushRow = () => {
    pushField();
    rows.push(row);
    row = [];
  };
  while (i < text.length) {
    const c = text[i] as string;
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += c;
      i += 1;
      continue;
    }
    if (c === '"' && field === "") {
      inQuotes = true;
      i += 1;
    } else if (c === delimiter) {
      pushField();
      i += 1;
    } else if (c === "\r") {
      if (text[i + 1] === "\n") i += 1;
      pushRow();
      i += 1;
    } else if (c === "\n") {
      pushRow();
      i += 1;
    } else {
      field += c;
      i += 1;
    }
  }
  if (field !== "" || row.length > 0) pushRow();
  return rows;
}

export interface ColumnProblem {
  column: string;
  code: "duplicate_column" | "unknown_column" | "missing_column" | "empty_header";
  message: string;
}

export interface ReadTable {
  headers: (string | null)[];
  rows: ImportRow[];
  problems: ColumnProblem[];
  /** Records that were completely empty (skipped). */
  skippedEmpty: number;
  tooManyRows: boolean;
}

/** A cell of any kind to text. Dates become yyyy-mm-dd. Empty cells and anything else become "". */
export function cellToText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v.trim();
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  return "";
}

/**
 * The first record is the header. Columns: the fixed ones plus attribute keys of the category. A problem is reported (not
 * thrown) for a duplicate or empty header, a missing product_name or price column, and a column that is neither fixed nor
 * an attribute of the category. Rows keep their record number, so errors point at the right line in the file.
 */
export function readTable(
  table: readonly (readonly unknown[])[],
  defs: readonly AttributeDef[],
): ReadTable {
  const problems: ColumnProblem[] = [];
  const first = table[0] ?? [];
  const headers = first.map((h) => normalizeHeader(cellToText(h)));
  const known = new Set<string>([...IMPORT_COLUMNS, ...defs.map((d) => d.key)]);
  const seen = new Set<string>();
  headers.forEach((h, i) => {
    if (h === null) {
      if (table.slice(1).some((r) => cellToText(r[i]) !== ""))
        problems.push({
          column: `#${i + 1}`,
          code: "empty_header",
          message: "This column has data but no header",
        });
      return;
    }
    if (seen.has(h))
      problems.push({
        column: h,
        code: "duplicate_column",
        message: "This column appears more than once",
      });
    seen.add(h);
    if (!known.has(h))
      problems.push({
        column: h,
        code: "unknown_column",
        message: "Not a column of the template and not an attribute of this category",
      });
  });
  for (const must of ["product_name", "price"]) {
    if (!seen.has(must))
      problems.push({ column: must, code: "missing_column", message: "This column is required" });
  }

  const rows: ImportRow[] = [];
  let skippedEmpty = 0;
  let tooManyRows = false;
  for (let r = 1; r < table.length; r += 1) {
    const rec = table[r] ?? [];
    const cells: Record<string, string> = {};
    headers.forEach((h, i) => {
      if (h === null || !known.has(h)) return;
      const text = cellToText(rec[i]).slice(0, IMPORT_LIMITS.maxCellChars + 1);
      if (text !== "" && cells[h] === undefined) cells[h] = text;
    });
    if (Object.keys(cells).length === 0) {
      skippedEmpty += 1;
      continue;
    }
    if (rows.length >= IMPORT_LIMITS.maxFileRows) {
      tooManyRows = true;
      break;
    }
    rows.push({ row: r + 1, cells });
  }
  return { headers, rows, problems, skippedEmpty, tooManyRows };
}

/** Same product, same key: ignoring case, accents of spacing and punctuation. Rows without a name get their own key. */
export function productKey(cells: Record<string, string>, row: number): string {
  const name = (cells["product_name"] ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  return name === "" ? `\u0000row-${row}` : name;
}

/**
 * Rows of one product must travel in ONE batch (the server groups products inside a batch only). This puts rows of the same
 * product next to each other, in order of first appearance, then fills batches without splitting a product. A batch holds at
 * most `maxRows` rows and about `maxBytes` of JSON.
 */
export function chunkImportRows(
  rows: readonly ImportRow[],
  options: { maxRows?: number; maxBytes?: number } = {},
): ImportRow[][] {
  const maxRows = Math.min(options.maxRows ?? 400, IMPORT_LIMITS.maxRowsPerBatch);
  const maxBytes = options.maxBytes ?? 600_000;
  const groups = new Map<string, ImportRow[]>();
  for (const r of rows) {
    const k = productKey(r.cells, r.row);
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  }
  const batches: ImportRow[][] = [];
  let current: ImportRow[] = [];
  let bytes = 0;
  for (const g of groups.values()) {
    const size = JSON.stringify(g).length;
    if (current.length > 0 && (current.length + g.length > maxRows || bytes + size > maxBytes)) {
      batches.push(current);
      current = [];
      bytes = 0;
    }
    current.push(...g);
    bytes += size;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

/** The header line of an empty template for a category: fixed columns, then its attributes (required ones are not marked). */
export function templateHeader(defs: readonly AttributeDef[]): string[] {
  return [...IMPORT_COLUMNS, ...defs.map((d) => d.key)];
}

/** One CSV line, quoting cells that need it. */
export function toCsvLine(cells: readonly string[]): string {
  return cells.map((c) => (/[",;\r\n\t]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",");
}
