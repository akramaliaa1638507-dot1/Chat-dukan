import type { AdjustStockRequest, AdjustmentReason, InventoryItem } from "../schemas/inventory.js";

/**
 * Form helpers for changing stock, shared by the web and the mobile screen. The screen keeps text; these functions turn it into
 * a request. `idempotencyKey` is made ONCE when the form opens (and again after a successful save), so pressing the button twice
 * or retrying after a lost answer sends the same key and can never change stock twice.
 */
export type StockMode = "set" | "add" | "remove";

export interface StockDraft {
  mode: StockMode;
  quantityText: string;
  reason: AdjustmentReason;
  note: string;
}

export const emptyStockDraft = (): StockDraft => ({
  mode: "add",
  quantityText: "",
  reason: "restock",
  note: "",
});

/** A change of mode may need another reason: a restock only adds, a count or removal is an adjustment. */
export function reasonForMode(mode: StockMode): AdjustmentReason {
  return mode === "add" ? "restock" : "adjustment";
}

/** Up to six digits and four decimals. Zero is accepted here (a count of zero is real); the caller decides when zero is not allowed. */
export function parseStockText(text: string): number | null {
  const m = /^(\d{1,9})(?:\.(\d{1,4}))?$/.exec(text.trim());
  if (!m) return null;
  return Number(`${m[1]}${m[2] ? `.${m[2]}` : ""}`);
}

export type StockFormResult =
  { ok: true; value: AdjustStockRequest } | { ok: false; field: "quantity" };

export function stockDraftToRequest(
  item: Pick<InventoryItem, "variant_id">,
  d: StockDraft,
  idempotencyKey: string,
): StockFormResult {
  const n = parseStockText(d.quantityText);
  if (n === null) return { ok: false, field: "quantity" };
  const reason = reasonForMode(d.mode);
  const note = d.note.trim();
  const base = {
    variant_id: item.variant_id,
    idempotency_key: idempotencyKey,
    reason,
    ...(note ? { note } : {}),
  };
  if (d.mode === "set")
    return { ok: true, value: { ...base, change: { mode: "set", quantity: n } } };
  if (n === 0) return { ok: false, field: "quantity" };
  return {
    ok: true,
    value: { ...base, change: { mode: "change", delta: d.mode === "add" ? n : -n } },
  };
}

/** "12", "2.25": no trailing zeros, no exponent, the unit code after it. Locale digits are left to the screen's number formatter. */
export function stockNumberText(n: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 4 }).format(n);
}
