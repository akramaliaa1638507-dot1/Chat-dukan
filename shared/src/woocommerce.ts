import { z } from "zod";
import { shopifyOrdersSchema } from "./shopify.js";

/** Phase 194: `/v1/shops/:shopId/woocommerce` (docs/18). The keys go in only; no answer ever has them. */
export const woocommerceConnectRequestSchema = z
  .object({
    store_url: z.string().trim().min(4).max(200),
    consumer_key: z.string().trim().regex(/^ck_[A-Za-z0-9]{20,100}$/),
    consumer_secret: z.string().trim().regex(/^cs_[A-Za-z0-9]{20,100}$/),
  })
  .strict();
export type WooCommerceConnectRequest = z.infer<typeof woocommerceConnectRequestSchema>;

export const woocommerceConnectionStateSchema = z
  .object({
    configured: z.boolean(),
    accounts: z.array(
      z
        .object({
          id: z.string().uuid(),
          status: z.enum(["pending", "connected", "error", "disabled", "revoked"]),
          store_url: z.string().nullable(),
          last_error: z.string().nullable(),
          last_sync_at: z.string().nullable(),
        })
        .strict(),
    ),
  })
  .strict();
export type WooCommerceConnectionState = z.infer<typeof woocommerceConnectionStateSchema>;

/** Phase 198: the newest orders that were meant for the store. Same shape as Shopify (same table). */
export const woocommerceOrdersSchema = shopifyOrdersSchema;
export type WooCommerceOrders = z.infer<typeof woocommerceOrdersSchema>;
