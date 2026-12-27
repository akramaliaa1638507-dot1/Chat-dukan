import { z } from "zod";

/**
 * Phase 185: the Shopify connection API of one shop (`/v1/shops/:shopId/shopify`, docs/17). Requests are strict.
 * `query` is the query string Shopify put on our page address, exactly as received: it is signed, so it is not taken apart on the client.
 * No answer has a token or a secret.
 */
export const shopifySignedQueryRequestSchema = z.object({ query: z.string().min(10).max(4096) }).strict();
export type ShopifySignedQueryRequest = z.infer<typeof shopifySignedQueryRequestSchema>;

export const shopifyStartResponseSchema = z.object({ authorize_url: z.string().url() }).strict();

export const shopifyConnectionStateSchema = z
  .object({
    /** False when this server has no Shopify app or no key for the credential store. */
    configured: z.boolean(),
    accounts: z.array(
      z
        .object({
          id: z.string().uuid(),
          status: z.enum(["pending", "connected", "error", "disabled", "revoked"]),
          shop_domain: z.string().nullable(),
          last_error: z.string().nullable(),
          last_sync_at: z.string().nullable(),
        })
        .strict(),
    ),
  })
  .strict();
export type ShopifyConnectionState = z.infer<typeof shopifyConnectionStateSchema>;

/** Phase 192: the newest orders that were meant for Shopify. Codes only, no customer data. */
export const shopifyOrdersSchema = z
  .object({
    orders: z.array(
      z
        .object({
          order_id: z.string().uuid(),
          order_number: z.number().int(),
          status: z.enum(["pending", "sending", "created", "failed", "unknown", "cancelled"]),
          error_code: z.string().nullable(),
        })
        .strict(),
    ),
  })
  .strict();
export type ShopifyOrders = z.infer<typeof shopifyOrdersSchema>;
export type ShopifyOrderRow = ShopifyOrders["orders"][number];

/** The six states of the approved mockup, plus one for a `failed` order that was only cancelled before sending. */
export type ShopifyOrderState = "sent" | "waiting" | "notSent" | "notSure" | "cancelled" | "cancelFailed" | "notNeeded";

export function shopifyOrderState(row: Pick<ShopifyOrderRow, "status" | "error_code">): ShopifyOrderState {
  if (row.error_code === "cancel_failed") return "cancelFailed";
  if (row.error_code === "cancel_unconfirmed" || row.status === "unknown") return "notSure";
  if (row.status === "created") return "sent";
  if (row.status === "cancelled") return "cancelled";
  if (row.status === "failed") return row.error_code === "order_cancelled" ? "notNeeded" : "notSent";
  return "waiting";
}

/** Why an order was not sent, as a text key under `shopify.reason`. */
export function shopifyOrderReason(code: string | null): "notStoreItem" | "discount" | "tax" | "reconnect" | "other" {
  if (code === "not_store_item") return "notStoreItem";
  if (code === "discount_not_supported") return "discount";
  if (code === "tax_not_supported") return "tax";
  return code === "reconnect_needed" ? "reconnect" : "other";
}
