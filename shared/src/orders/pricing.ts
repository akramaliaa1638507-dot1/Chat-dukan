import { withinAutoLimit } from "./states.js";
import type { OrderMode } from "./states.js";

/**
 * Phase 100 (old name 35, part 1): the PRICING of an order, as pure code. No database, no clock, no network. The prices always come from the catalog
 * (`PricedVariant`), never from the request: the request only says which variant and how many. All money is whole minor units (safe integers).
 * The same function prices a draft when it is created and prices it again when it goes to the customer, so a price that changed in between is found.
 */
export const MAX_ORDER_LINES = 100;
export const MAX_LINE_QUANTITY = 100_000;
/** No order may reach this total (matches the largest single price the catalog allows, 1,000,000,000, times a few lines). */
export const MAX_ORDER_TOTAL_MINOR = 1_000_000_000_000;

export interface LineRequest {
  variantId: string;
  quantity: number;
}

/** What the catalog says about one variant right now. `sellable` is false for an archived variant or a product that is not active. */
export interface PricedVariant {
  id: string;
  productName: string;
  variantName: string;
  sku: string | null;
  unitPriceMinor: number;
  attributes: Record<string, unknown>;
  /** The smallest quantity the catalog sells, and the step it is sold in (a pack of 5). A quantity must be at least the first and a multiple of the second. */
  minQuantity: number;
  quantityStep: number;
  sellable: boolean;
}

export interface PricedLine {
  variantId: string;
  productName: string;
  variantName: string;
  sku: string | null;
  unitPriceMinor: number;
  quantity: number;
  lineTotalMinor: number;
  attributes: Record<string, unknown>;
}

export interface Adjustments {
  discountMinor: number;
  deliveryFeeMinor: number;
  taxMinor: number;
}

export interface OrderTotals {
  subtotalMinor: number;
  discountMinor: number;
  deliveryFeeMinor: number;
  taxMinor: number;
  totalMinor: number;
}

export type PricingErrorCode =
  | "empty_order"
  | "too_many_lines"
  | "bad_quantity"
  | "duplicate_variant"
  | "unknown_variant"
  | "not_sellable"
  | "bad_adjustment"
  | "discount_exceeds_subtotal"
  | "amount_too_large";

export interface PricingIssue {
  code: PricingErrorCode;
  variantId?: string;
}

export type PricingResult =
  { ok: true; lines: PricedLine[]; totals: OrderTotals } | { ok: false; issues: PricingIssue[] };

const isMinor = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

/** Prices an order. Reports EVERY problem found, so a caller can show them together. A request with a problem gets no totals. */
export function priceOrder(
  requested: readonly LineRequest[],
  catalog: ReadonlyMap<string, PricedVariant>,
  adj: Adjustments,
): PricingResult {
  const issues: PricingIssue[] = [];
  if (requested.length === 0) return { ok: false, issues: [{ code: "empty_order" }] };
  if (requested.length > MAX_ORDER_LINES)
    return { ok: false, issues: [{ code: "too_many_lines" }] };
  if (!isMinor(adj.discountMinor) || !isMinor(adj.deliveryFeeMinor) || !isMinor(adj.taxMinor))
    issues.push({ code: "bad_adjustment" });

  const seen = new Set<string>();
  const lines: PricedLine[] = [];
  let subtotal = 0;
  for (const r of requested) {
    if (seen.has(r.variantId)) {
      issues.push({ code: "duplicate_variant", variantId: r.variantId });
      continue;
    }
    seen.add(r.variantId);
    if (!Number.isSafeInteger(r.quantity) || r.quantity < 1 || r.quantity > MAX_LINE_QUANTITY) {
      issues.push({ code: "bad_quantity", variantId: r.variantId });
      continue;
    }
    const v = catalog.get(r.variantId);
    if (!v) {
      issues.push({ code: "unknown_variant", variantId: r.variantId });
      continue;
    }
    if (!v.sellable) {
      issues.push({ code: "not_sellable", variantId: r.variantId });
      continue;
    }
    const steps = r.quantity / v.quantityStep;
    if (
      r.quantity < v.minQuantity ||
      !(v.quantityStep > 0) ||
      Math.abs(steps - Math.round(steps)) > 1e-9
    ) {
      issues.push({ code: "bad_quantity", variantId: r.variantId });
      continue;
    }
    const lineTotal = v.unitPriceMinor * r.quantity;
    if (!Number.isSafeInteger(lineTotal) || lineTotal > MAX_ORDER_TOTAL_MINOR) {
      issues.push({ code: "amount_too_large", variantId: r.variantId });
      continue;
    }
    subtotal += lineTotal;
    lines.push({
      variantId: v.id,
      productName: v.productName,
      variantName: v.variantName,
      sku: v.sku,
      unitPriceMinor: v.unitPriceMinor,
      quantity: r.quantity,
      lineTotalMinor: lineTotal,
      attributes: v.attributes,
    });
  }
  if (issues.length > 0) return { ok: false, issues };
  if (adj.discountMinor > subtotal)
    return { ok: false, issues: [{ code: "discount_exceeds_subtotal" }] };
  const total = subtotal - adj.discountMinor + adj.deliveryFeeMinor + adj.taxMinor;
  if (
    !Number.isSafeInteger(total) ||
    subtotal > MAX_ORDER_TOTAL_MINOR ||
    total > MAX_ORDER_TOTAL_MINOR
  )
    return { ok: false, issues: [{ code: "amount_too_large" }] };
  return {
    ok: true,
    lines,
    totals: {
      subtotalMinor: subtotal,
      discountMinor: adj.discountMinor,
      deliveryFeeMinor: adj.deliveryFeeMinor,
      taxMinor: adj.taxMinor,
      totalMinor: total,
    },
  };
}

/** The shop setting `order_mode` is `automatic` or `approval` (settings migration); the state machine says `auto`. One place makes the translation. */
export function orderModeOf(setting: string): OrderMode {
  return setting === "automatic" ? "auto" : "approval";
}

/**
 * Where an order will go when the customer confirms it, from the shop's mode and limit. `accepted` only in auto mode with a set limit and a total within it;
 * everything else (including an odd figure or no limit) goes to the merchant. The same rule `checkTransition` applies, so the preview cannot disagree.
 */
export function confirmationPath(
  settingMode: string,
  totalMinor: number,
  autoLimitMinor: number | null,
): "accepted" | "awaiting_approval" {
  return withinAutoLimit(orderModeOf(settingMode), totalMinor, autoLimitMinor)
    ? "accepted"
    : "awaiting_approval";
}

/** True when two priced results differ in any line price or in the total: a price changed while the order was a draft. */
export function pricesChanged(
  before: {
    lines: readonly { variantId: string; unitPriceMinor: number; quantity: number }[];
    totalMinor: number;
  },
  after: { lines: readonly PricedLine[]; totals: OrderTotals },
): boolean {
  if (before.totalMinor !== after.totals.totalMinor || before.lines.length !== after.lines.length)
    return true;
  const now = new Map(after.lines.map((l) => [l.variantId, l]));
  return before.lines.some((b) => {
    const a = now.get(b.variantId);
    return !a || a.unitPriceMinor !== b.unitPriceMinor || a.quantity !== b.quantity;
  });
}
