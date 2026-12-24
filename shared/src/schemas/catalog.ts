import { z } from "zod";

/**
 * Catalog: products and variants (docs/02 section 30). A product is what the shop sells; a variant is what a customer
 * orders (one price per unit, one optional SKU). Prices are integer minor units of the SHOP's currency, per ONE `unit_code`.
 * The currency comes from the shop and is returned in every answer, never sent by the client. Nothing is deleted: products
 * and variants are archived. Category specific properties live in `attributes` (validated at runtime against the category's
 * definitions), so a new business category needs no schema change.
 */
export const PRODUCT_LIMITS = {
  /** Products that are not archived, per shop. A guess, to be tuned with real shops (brief item 101). */
  maxProducts: 5000,
  maxVariantsPerProduct: 100,
  maxVariantsOnCreate: 20,
  maxPriceMinor: 1_000_000_000,
  maxQuantity: 1_000_000,
  pageSize: 50,
  maxPageSize: 100,
} as const;

export const PRODUCT_STATUSES = ["draft", "active", "archived"] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];
export const VARIANT_STATUSES = ["active", "archived"] as const;
export type VariantStatus = (typeof VARIANT_STATUSES)[number];
export const TRACKING_MODES = ["none", "serial", "batch"] as const;
export type TrackingMode = (typeof TRACKING_MODES)[number];

/** Letters, digits, dot, underscore, hyphen. Same rule as the database check. */
export const SKU_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
export const KEY_PATTERN = /^[a-z][a-z0-9_]{1,62}$/;
/** Up to four decimal places, like the database column numeric(12,4). */
const quantityField = z
  .number()
  .gt(0)
  .max(PRODUCT_LIMITS.maxQuantity)
  .refine((n) => Math.abs(n * 10_000 - Math.round(n * 10_000)) < 1e-6, "at most 4 decimal places");

const nameField = (max: number) => z.string().trim().min(1).max(max);
const skuField = z
  .string()
  .regex(SKU_PATTERN, "SKU may use letters, digits, dot, underscore and hyphen (up to 64)");
const priceField = z.number().int().min(1).max(PRODUCT_LIMITS.maxPriceMinor);
/** Values of category attributes. Their meaning is checked by the service against the category definitions. */
export const attributeValuesSchema = z.record(
  z.string().regex(/^[a-z][a-z0-9_]{0,40}$/),
  z.union([z.string().max(500), z.number(), z.boolean()]),
);

export const variantInputSchema = z
  .object({
    name: nameField(120),
    sku: skuField.nullable().optional(),
    /** Price of ONE unit (one kg, one piece). */
    price_minor: priceField,
    /** Default: the unit of the category. */
    unit_code: z.string().regex(KEY_PATTERN).optional(),
    quantity_step: quantityField.optional(),
    min_quantity: quantityField.optional(),
    /** Default: the tracking of the category (serial numbers for phones). */
    tracking: z.enum(TRACKING_MODES).optional(),
    attributes: attributeValuesSchema.optional(),
  })
  .strict();
export type VariantInput = z.infer<typeof variantInputSchema>;

export const createProductRequestSchema = z
  .object({
    name: nameField(200),
    description: z.string().trim().max(2000).nullable().optional(),
    /** Default `general`. Must be an active category. */
    category_key: z.string().regex(KEY_PATTERN).optional(),
    attributes: attributeValuesSchema.optional(),
    /** A new product is `active` unless the merchant keeps it as a draft. */
    status: z.enum(["draft", "active"]).optional(),
    variants: z.array(variantInputSchema).min(1).max(PRODUCT_LIMITS.maxVariantsOnCreate),
  })
  .strict();
export type CreateProductRequest = z.infer<typeof createProductRequestSchema>;

export const updateProductRequestSchema = z
  .object({
    name: nameField(200).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    /** Only while the product is a draft (409 `category_locked` afterwards). */
    category_key: z.string().regex(KEY_PATTERN).optional(),
    /** Replaces the whole attribute set of the product. */
    attributes: attributeValuesSchema.optional(),
    status: z.enum(PRODUCT_STATUSES).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to change" });
export type UpdateProductRequest = z.infer<typeof updateProductRequestSchema>;

export const createVariantRequestSchema = variantInputSchema;
export type CreateVariantRequest = VariantInput;

export const updateVariantRequestSchema = z
  .object({
    name: nameField(120).optional(),
    sku: skuField.nullable().optional(),
    price_minor: priceField.optional(),
    unit_code: z.string().regex(KEY_PATTERN).optional(),
    quantity_step: quantityField.optional(),
    min_quantity: quantityField.optional(),
    tracking: z.enum(TRACKING_MODES).optional(),
    /** Replaces the whole attribute set of the variant. */
    attributes: attributeValuesSchema.optional(),
    status: z.enum(VARIANT_STATUSES).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to change" });
export type UpdateVariantRequest = z.infer<typeof updateVariantRequestSchema>;

/** Query string of the list. Numbers arrive as text. */
export const listProductsQuerySchema = z
  .object({
    status: z.enum(PRODUCT_STATUSES).optional(),
    category_key: z.string().regex(KEY_PATTERN).optional(),
    q: z.string().trim().min(1).max(100).optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PRODUCT_LIMITS.maxPageSize)
      .default(PRODUCT_LIMITS.pageSize),
    offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  })
  .strict();
export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;

export const variantSchema = z.object({
  id: z.string().uuid(),
  product_id: z.string().uuid(),
  name: z.string(),
  sku: z.string().nullable(),
  price_minor: z.number().int(),
  currency: z.string(),
  unit_code: z.string(),
  quantity_step: z.number(),
  min_quantity: z.number(),
  tracking: z.enum(TRACKING_MODES),
  attributes: attributeValuesSchema,
  status: z.enum(VARIANT_STATUSES),
  position: z.number().int(),
});
export type Variant = z.infer<typeof variantSchema>;

export const productSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  description: z.string().nullable(),
  category_key: z.string(),
  attributes: attributeValuesSchema,
  status: z.enum(PRODUCT_STATUSES),
  variants: z.array(variantSchema),
  created_at: z.string(),
  updated_at: z.string(),
});
export type Product = z.infer<typeof productSchema>;

/** One row of the list. The price range and the count look at ACTIVE variants only. */
export const productSummarySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  category_key: z.string(),
  status: z.enum(PRODUCT_STATUSES),
  active_variant_count: z.number().int(),
  price_min_minor: z.number().int().nullable(),
  price_max_minor: z.number().int().nullable(),
  currency: z.string(),
  updated_at: z.string(),
});
export type ProductSummary = z.infer<typeof productSummarySchema>;

export const productPageSchema = z.object({
  products: z.array(productSummarySchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});
export type ProductPage = z.infer<typeof productPageSchema>;

// ---------------------------------------------------------------- registry answers (GET /v1/catalog/...)

const labelsSchema = z.record(z.string(), z.string());

export const unitSchema = z.object({
  code: z.string(),
  kind: z.enum(["count", "weight", "volume", "length"]),
  allows_fraction: z.boolean(),
  name: z.string(),
});
export type CatalogUnit = z.infer<typeof unitSchema>;
export const unitListSchema = z.object({ units: z.array(unitSchema) });

export const attributeDefSchema = z.object({
  key: z.string(),
  level: z.enum(["product", "variant"]),
  value_type: z.enum(["text", "integer", "decimal", "boolean", "enum", "date"]),
  labels: labelsSchema,
  required: z.boolean(),
  constraints: z
    .object({
      min: z.number().optional(),
      max: z.number().optional(),
      max_length: z.number().optional(),
      decimals: z.number().optional(),
      options: z.array(z.string()).optional(),
    })
    .passthrough(),
  position: z.number().int(),
});

export const categorySummarySchema = z.object({
  key: z.string(),
  parent_key: z.string().nullable(),
  labels: labelsSchema,
  default_unit: z.string(),
  default_tracking: z.enum(TRACKING_MODES),
});
export type CategorySummary = z.infer<typeof categorySummarySchema>;

export const categoryListSchema = z.object({
  categories: z.array(categorySummarySchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});
export type CategoryList = z.infer<typeof categoryListSchema>;

/** One category with ALL its attribute definitions, including those inherited from parent categories. */
export const categoryDetailSchema = categorySummarySchema.extend({
  attributes: z.array(attributeDefSchema),
});
export type CategoryDetail = z.infer<typeof categoryDetailSchema>;

export const listCategoriesQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(60).optional(),
    parent_key: z.string().regex(KEY_PATTERN).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  })
  .strict();
export type ListCategoriesQuery = z.infer<typeof listCategoriesQuerySchema>;
