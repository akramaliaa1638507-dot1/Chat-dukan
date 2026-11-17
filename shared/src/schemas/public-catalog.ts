import { z } from "zod";

/**
 * Public catalog link page (docs/02 section 34). Two different doors share this file:
 *
 *  1. The PUBLIC read, `GET /v1/public/catalog/:slug`, needs no sign-in. It shows an active shop's offered products to anyone who
 *     has the link, so the answer is built from an allow list: a name, a price, a unit, in stock or not. It never carries the
 *     shop id, a SKU, stock numbers, who created what, or any draft or archived item. These schemas strip every other field, so a
 *     column added to the database later cannot reach a visitor by accident.
 *  2. The MERCHANT switch, `GET` and `PUT /v1/shops/:shopId/catalog-page`, turns the page on or off (catalog.read, catalog.write).
 *     A shop's page is OFF until a person turns it on.
 */
export const PUBLIC_CATALOG_LIMITS = {
  pageSize: 24,
  maxPageSize: 48,
  maxOffset: 10_000,
} as const;

/** The shop slug rule of the database (`shops.slug` check). A malformed slug is "not found", not an error. */
export const SHOP_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/;
const CATEGORY_KEY_PATTERN = /^[a-z][a-z0-9_]{1,62}$/;

export const publicCatalogQuerySchema = z
  .object({
    /** Only products of this category (a key from the shop's own category list in the answer). */
    category: z.string().regex(CATEGORY_KEY_PATTERN).optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PUBLIC_CATALOG_LIMITS.maxPageSize)
      .default(PUBLIC_CATALOG_LIMITS.pageSize),
    offset: z.coerce.number().int().min(0).max(PUBLIC_CATALOG_LIMITS.maxOffset).default(0),
  })
  .strict();
export type PublicCatalogQuery = z.infer<typeof publicCatalogQuerySchema>;

export const publicCatalogShopSchema = z.object({
  name: z.string(),
  slug: z.string(),
  /** Currency of every price on the page (ISO 4217). */
  currency: z.string().length(3),
  /** Language of the page (the shop's default language; the visitor may switch between the UI languages). */
  language: z.string(),
});

export const publicVariantSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  /** Price of ONE unit, in minor units of the shop currency. */
  price_minor: z.number().int().positive(),
  unit_code: z.string(),
  unit_name: z.string(),
  quantity_step: z.number().positive(),
  min_quantity: z.number().positive(),
  /** Only "can be sold now or not". The count is never shown. A variant nobody counted is not in stock. */
  in_stock: z.boolean(),
});

export const publicProductSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  description: z.string().nullable(),
  category_key: z.string(),
  category_label: z.string(),
  variants: z.array(publicVariantSchema).min(1),
});

export const publicCategorySchema = z.object({ key: z.string(), label: z.string() });

export const publicCatalogPageSchema = z.object({
  shop: publicCatalogShopSchema,
  /** The categories the shop offers products in right now (for the filter). */
  categories: z.array(publicCategorySchema),
  products: z.array(publicProductSchema),
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
});

export type PublicCatalogShop = z.infer<typeof publicCatalogShopSchema>;
export type PublicVariant = z.infer<typeof publicVariantSchema>;
export type PublicProduct = z.infer<typeof publicProductSchema>;
export type PublicCategory = z.infer<typeof publicCategorySchema>;
export type PublicCatalogPage = z.infer<typeof publicCatalogPageSchema>;

/** What a merchant sees on the switch screen. */
export const catalogPageStateSchema = z.object({
  enabled: z.boolean(),
  slug: z.string(),
  /** False while the shop is still in setup or is not active: the page cannot be turned on then (it can always be turned off). */
  can_enable: z.boolean(),
});
export type CatalogPageState = z.infer<typeof catalogPageStateSchema>;

/** Full replacement, so sending the same body twice is harmless. A shop id in the body is refused (strict). */
export const setCatalogPageRequestSchema = z.object({ enabled: z.boolean() }).strict();
export type SetCatalogPageRequest = z.infer<typeof setCatalogPageRequestSchema>;
