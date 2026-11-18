import { z } from "zod";
import { KEY_PATTERN } from "./catalog.js";

/**
 * Bulk product import (phase 14, docs/02 section 32). The browser reads a CSV or Excel file and sends the rows as JSON in
 * batches. Every cell is text; the server turns it into numbers using the column. One row is one VARIANT; rows with the
 * same product name (ignoring case and spaces) in one batch are one product. The shop currency comes from the shop, never
 * from the file. Money in the file is in whole currency units ("250" or "250.50").
 */
export const IMPORT_LIMITS = {
  maxRowsPerBatch: 500,
  maxBatches: 1000,
  maxFileRows: 5000,
  maxColumns: 60,
  maxCellChars: 500,
  /** Variants of one imported product, the same as creating a product by hand. */
  maxVariantsPerProduct: 20,
  maxFileBytes: 5_000_000,
  /** Problems kept per batch (the rest are only counted). */
  maxErrorsKept: 100,
  maxProductsListed: 200,
} as const;

/** The fixed columns. Every other column must be an attribute key of the chosen category. */
export const IMPORT_COLUMNS = [
  "product_name",
  "description",
  "variant_name",
  "sku",
  "price",
  "unit",
  "quantity_step",
  "min_quantity",
] as const;
export type ImportColumn = (typeof IMPORT_COLUMNS)[number];

const cellKey = z.string().regex(/^[a-z][a-z0-9_]{0,40}$/);

export const importRowSchema = z
  .object({
    /** Record number in the file, starting at 1 for the header, so the first data row is 2. */
    row: z.number().int().min(2).max(1_000_000),
    cells: z
      .record(cellKey, z.string().max(IMPORT_LIMITS.maxCellChars))
      .refine((c) => Object.keys(c).length <= IMPORT_LIMITS.maxColumns, {
        message: "Too many columns",
      }),
  })
  .strict();
export type ImportRow = z.infer<typeof importRowSchema>;

export const importProductsRequestSchema = z
  .object({
    /** One per file, chosen by the browser. Every batch of the file carries it. */
    import_id: z.string().uuid(),
    /** 1 to 1000. Sending the same import_id and batch_no again returns the stored answer and creates nothing. */
    batch_no: z.number().int().min(1).max(IMPORT_LIMITS.maxBatches),
    /** true: check only, write nothing. */
    dry_run: z.boolean(),
    source: z.enum(["csv", "xlsx"]),
    file_name: z.string().trim().min(1).max(200).optional(),
    category_key: z.string().regex(KEY_PATTERN).optional(),
    /** draft products may be incomplete; active products must have every required attribute. */
    status: z.enum(["draft", "active"]).optional(),
    rows: z.array(importRowSchema).min(1).max(IMPORT_LIMITS.maxRowsPerBatch),
  })
  .strict();
export type ImportProductsRequest = z.infer<typeof importProductsRequestSchema>;

export const importErrorSchema = z.object({
  row: z.number().int(),
  column: z.string().optional(),
  code: z.string(),
  message: z.string(),
});
export type ImportError = z.infer<typeof importErrorSchema>;

export const importProductOutcomeSchema = z.object({
  name: z.string(),
  rows: z.array(z.number().int()),
  outcome: z.enum(["created", "would_create", "rejected"]),
  product_id: z.string().uuid().optional(),
});
export type ImportProductOutcome = z.infer<typeof importProductOutcomeSchema>;

export const importResultSchema = z.object({
  import_id: z.string().uuid(),
  batch_no: z.number().int(),
  dry_run: z.boolean(),
  /** true: this batch was imported earlier; nothing was created now. */
  replayed: z.boolean(),
  totals: z.object({
    rows_received: z.number().int(),
    /** Created (commit) or that would be created (dry run). */
    products_accepted: z.number().int(),
    variants_accepted: z.number().int(),
    products_rejected: z.number().int(),
    rows_rejected: z.number().int(),
  }),
  errors: z.array(importErrorSchema),
  errors_truncated: z.boolean(),
  /** At most 200 products. Not kept for a replayed batch. */
  products: z.array(importProductOutcomeSchema),
});
export type ImportResult = z.infer<typeof importResultSchema>;
