import { minorToMajorText } from "@chatdukan/shared";

/**
 * Phase 189 (pure): an accepted ChatDukan order as the variables of Shopify `orderCreate` (docs/17). Shopify then lowers its
 * own stock. NO customer data is sent: only items, amounts and our order number.
 */
export interface ExportOrder {
  id: string;
  orderNumber: number;
  currency: string;
  discountMinor: number;
  deliveryFeeMinor: number;
  taxMinor: number;
  items: readonly { variantId: string | null; quantity: number; unitPriceMinor: number }[];
}

export type ExportRefusal = "no_items" | "not_store_item" | "discount_not_supported" | "tax_not_supported";

export type ExportResult = { ok: true; variables: Record<string, unknown> } | { ok: false; reason: ExportRefusal };

/** The tag by which a lost answer can be looked up, so the order is not created twice. */
export const exportTag = (orderId: string): string => `chatdukan-${orderId.replaceAll("-", "")}`;

/** `storeVariants`: our variant id to the store's variant id (digits), from external_refs of the connected account. */
export function buildOrderCreate(order: ExportOrder, storeVariants: ReadonlyMap<string, string>): ExportResult {
  if (order.items.length === 0) return { ok: false, reason: "no_items" };
  // Totals that we cannot reproduce exactly are refused, not sent wrong.
  if (order.discountMinor > 0) return { ok: false, reason: "discount_not_supported" };
  if (order.taxMinor > 0) return { ok: false, reason: "tax_not_supported" };
  const money = (minor: number) => ({ shopMoney: { amount: minorToMajorText(minor, order.currency), currencyCode: order.currency } });
  const lineItems = [];
  for (const item of order.items) {
    const external = item.variantId === null ? undefined : storeVariants.get(item.variantId);
    if (!external) return { ok: false, reason: "not_store_item" };
    lineItems.push({ variantId: `gid://shopify/ProductVariant/${external}`, quantity: item.quantity, priceSet: money(item.unitPriceMinor) });
  }
  return {
    ok: true,
    variables: {
      order: {
        currency: order.currency,
        financialStatus: "PENDING",
        lineItems,
        sourceIdentifier: order.id,
        tags: [exportTag(order.id)],
        note: `ChatDukan order ${order.orderNumber}`,
        ...(order.deliveryFeeMinor > 0 ? { shippingLines: [{ title: "Delivery", priceSet: money(order.deliveryFeeMinor) }] } : {}),
      },
      options: { inventoryBehaviour: "DECREMENT_OBEYING_POLICY", sendReceipt: false, sendFulfillmentReceipt: false },
    },
  };
}
