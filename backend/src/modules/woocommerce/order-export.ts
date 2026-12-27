import { minorToMajorText } from "@chatdukan/shared";
import type { ExportOrder, ExportRefusal } from "../shopify/order-export.js";

/** Phase 197 (pure): an accepted order as a WooCommerce REST order. NO customer data. */
export const WOO_ORDER_META = "_chatdukan_order_id";

export type WooExportResult = { ok: true; body: Record<string, unknown> } | { ok: false; reason: ExportRefusal };

/** `store`: our variant id to the store's product id and variant id (digits); they are equal for a simple product. */
export function buildWooOrder(order: ExportOrder, store: ReadonlyMap<string, { productId: string; variantId: string }>): WooExportResult {
  if (order.items.length === 0) return { ok: false, reason: "no_items" };
  if (order.discountMinor > 0) return { ok: false, reason: "discount_not_supported" };
  if (order.taxMinor > 0) return { ok: false, reason: "tax_not_supported" };
  const money = (minor: number) => minorToMajorText(minor, order.currency);
  const lines = [];
  for (const item of order.items) {
    const ref = item.variantId === null ? undefined : store.get(item.variantId);
    if (!ref) return { ok: false, reason: "not_store_item" };
    const total = money(item.unitPriceMinor * item.quantity);
    lines.push({ product_id: Number(ref.productId), ...(ref.variantId !== ref.productId ? { variation_id: Number(ref.variantId) } : {}), quantity: item.quantity, subtotal: total, total });
  }
  return {
    ok: true,
    body: {
      // `on-hold`: not paid yet, and WooCommerce lowers its stock for this status.
      status: "on-hold",
      set_paid: false,
      currency: order.currency,
      line_items: lines,
      ...(order.deliveryFeeMinor > 0 ? { shipping_lines: [{ method_id: "flat_rate", method_title: "Delivery", total: money(order.deliveryFeeMinor) }] } : {}),
      customer_note: `ChatDukan order ${order.orderNumber}`,
      meta_data: [{ key: WOO_ORDER_META, value: order.id }],
    },
  };
}
