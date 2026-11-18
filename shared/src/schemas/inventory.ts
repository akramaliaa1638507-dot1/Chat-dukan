import { z } from "zod";

/**
 * Inventory (docs/02 section 33). Stock is kept per variant, in the unit of the variant (pieces, kg, litres), with up to four
 * decimal places. `available` is `on_hand - reserved`: what a customer may still be promised. Reservations are made by the
 * order service (phase 35) and the expiry job (phase 18), not by a route; the routes here only read stock and let a person
 * change it. Every change is a movement in an append only ledger.
 */
export const INVENTORY_LIMITS = {
  maxQuantity: 1_000_000_000,
  pageSize: 50,
  maxPageSize: 100,
  maxNoteLength: 200,
} as const;

export const MOVEMENT_REASONS = [
  "reserve",
  "release",
  "expire",
  "sale",
  "restock",
  "adjustment",
  "cancel_restore",
  "external_sync",
] as const;
export type MovementReason = (typeof MOVEMENT_REASONS)[number];
export const MOVEMENT_SOURCES = ["user", "system", "ai", "external"] as const;
export type MovementSource = (typeof MOVEMENT_SOURCES)[number];

/** Up to four decimal places, like the database column numeric(14,4). */
const stockNumber = z
  .number()
  .finite()
  .refine((n) => Math.abs(n * 10_000 - Math.round(n * 10_000)) < 1e-6, "at most 4 decimal places");

/** What a person may type as the reason of a change. The system reasons (reserve, sale, ...) are not available to a screen. */
export const ADJUSTMENT_REASONS = ["restock", "adjustment"] as const;
export type AdjustmentReason = (typeof ADJUSTMENT_REASONS)[number];

/**
 * Changing the stock of one variant. `set` says "the shelf count is this number" (a stock count); `change` says "add or remove
 * this much" (a delivery arrived, three broke). `idempotency_key` is made by the screen once per button press, so a double tap
 * or a retry after a lost answer never changes stock twice.
 */
export const adjustStockRequestSchema = z
  .object({
    variant_id: z.string().uuid(),
    idempotency_key: z.string().uuid(),
    reason: z.enum(ADJUSTMENT_REASONS),
    note: z.string().trim().min(1).max(INVENTORY_LIMITS.maxNoteLength).optional(),
    change: z.discriminatedUnion("mode", [
      z
        .object({
          mode: z.literal("set"),
          quantity: stockNumber.min(0).max(INVENTORY_LIMITS.maxQuantity),
        })
        .strict(),
      z
        .object({
          mode: z.literal("change"),
          delta: stockNumber
            .refine((n) => n !== 0, "must not be zero")
            .refine((n) => Math.abs(n) <= INVENTORY_LIMITS.maxQuantity, "too large"),
        })
        .strict(),
    ]),
  })
  .strict();
export type AdjustStockRequest = z.infer<typeof adjustStockRequestSchema>;

export const listInventoryQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(100).optional(),
    /** Only variants with nothing available (including those never counted). */
    out_of_stock: z
      .enum(["true", "false"])
      .transform((v) => v === "true")
      .optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(INVENTORY_LIMITS.maxPageSize)
      .default(INVENTORY_LIMITS.pageSize),
    offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  })
  .strict();
export type ListInventoryQuery = z.infer<typeof listInventoryQuerySchema>;

export const listMovementsQuerySchema = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(INVENTORY_LIMITS.maxPageSize)
      .default(INVENTORY_LIMITS.pageSize),
    offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  })
  .strict();
export type ListMovementsQuery = z.infer<typeof listMovementsQuerySchema>;

/** One variant with its stock. `counted` is false for a variant nobody has counted yet (it has no stock and cannot be sold). */
export const inventoryItemSchema = z.object({
  variant_id: z.string().uuid(),
  product_id: z.string().uuid(),
  product_name: z.string(),
  variant_name: z.string(),
  sku: z.string().nullable(),
  unit_code: z.string(),
  tracking: z.enum(["none", "serial", "batch"]),
  product_status: z.enum(["draft", "active", "archived"]),
  variant_status: z.enum(["active", "archived"]),
  counted: z.boolean(),
  on_hand: z.number(),
  reserved: z.number(),
  available: z.number(),
  version: z.number().int(),
  updated_at: z.string().nullable(),
});
export type InventoryItem = z.infer<typeof inventoryItemSchema>;

export const inventoryPageSchema = z.object({
  items: z.array(inventoryItemSchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});
export type InventoryPage = z.infer<typeof inventoryPageSchema>;

export const movementSchema = z.object({
  id: z.number().int(),
  reason: z.enum(MOVEMENT_REASONS),
  delta_on_hand: z.number(),
  delta_reserved: z.number(),
  on_hand_after: z.number(),
  reserved_after: z.number(),
  source: z.enum(MOVEMENT_SOURCES),
  note: z.string().nullable(),
  order_id: z.string().uuid().nullable(),
  created_at: z.string(),
});
export type Movement = z.infer<typeof movementSchema>;

export const movementPageSchema = z.object({
  movements: z.array(movementSchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});
export type MovementPage = z.infer<typeof movementPageSchema>;

/** The answer to a change: the variant as it is now, and whether this was a repeat of an earlier request (nothing changed). */
export const adjustStockResultSchema = z.object({
  item: inventoryItemSchema,
  replayed: z.boolean(),
});
export type AdjustStockResult = z.infer<typeof adjustStockResultSchema>;
