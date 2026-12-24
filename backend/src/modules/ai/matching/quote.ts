import type { MatchVariant } from "./matcher.js";

/**
 * Price and stock of one line (phase 27-1, docs/02 section 14 stage 4). PURE. The backend computes the price from the variant row and
 * checks the stock from the stock row. The AI never supplies either. Money is integer minor units; quantity is checked in
 * ten-thousandths so a step of 0.25 or 0.0001 is exact. A variant without a stock row has UNKNOWN stock: nothing is promised.
 */
export type LineIssue =
  "quantity_missing" | "below_minimum" | "bad_step" | "out_of_stock" | "stock_unknown";

export interface QuotedLine {
  variantId: string;
  productId: string;
  name: string;
  unitCode: string;
  quantity: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
  available: number;
}

export type QuoteResult =
  { ok: true; line: QuotedLine } | { ok: false; issue: LineIssue; available: number | null };

const SCALE = 10_000;
const scaled = (n: number): number => Math.round(n * SCALE);

export function labelOf(v: Pick<MatchVariant, "productName" | "variantName">): string {
  const p = v.productName.trim();
  const n = v.variantName.trim();
  return n === "" || n.toLowerCase() === p.toLowerCase() ? p : `${p} ${n}`;
}

export function quoteLine(v: MatchVariant, quantity: number | null): QuoteResult {
  if (quantity === null || !Number.isFinite(quantity) || quantity <= 0)
    return { ok: false, issue: "quantity_missing", available: null };
  const q4 = scaled(quantity);
  if (q4 < scaled(v.minQuantity)) return { ok: false, issue: "below_minimum", available: null };
  const step4 = scaled(v.quantityStep);
  if (step4 <= 0 || q4 % step4 !== 0) return { ok: false, issue: "bad_step", available: null };
  if (!v.counted) return { ok: false, issue: "stock_unknown", available: null };
  if (v.available < quantity) return { ok: false, issue: "out_of_stock", available: v.available };
  // Round half up, in whole minor units, with BigInt so nothing is lost on the way.
  const total = (BigInt(v.priceMinor) * BigInt(q4) + BigInt(SCALE / 2)) / BigInt(SCALE);
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("quote: line total out of range");
  return {
    ok: true,
    line: {
      variantId: v.variantId,
      productId: v.productId,
      name: labelOf(v),
      unitCode: v.unitCode,
      quantity,
      unitPriceMinor: v.priceMinor,
      lineTotalMinor: Number(total),
      available: v.available,
    },
  };
}

export function sumMinor(lines: readonly Pick<QuotedLine, "lineTotalMinor">[]): number {
  let t = 0n;
  for (const l of lines) t += BigInt(l.lineTotalMinor);
  if (t > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("quote: total out of range");
  return Number(t);
}
