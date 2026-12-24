import { matchItem } from "./matcher.js";
import type { MatchVariant } from "./matcher.js";
import { labelOf } from "./quote.js";
import type { ItemInput } from "./resolve.js";

/**
 * Looking things up for a QUESTION (phase 28B-3, docs/02 section 14): "how much is sugar", "do you have rice", "is the shirt in stock".
 * PURE over the rows it is given. Same matcher as an order (the decision is ours, never the model's), but no quantity is needed and
 * nothing is quoted or promised: the answer is the price of ONE unit and a stock STATE. The exact stock number is NOT given to the
 * customer (owner to confirm, brief item 303): a count that is read now may be gone in a minute, and a state cannot be turned into a promise.
 * A variant without a stock row has UNKNOWN stock, as in an order.
 */
export type StockState = "in_stock" | "out_of_stock" | "unknown";

export interface ItemInfo {
  /** Product and variant name, written by the shop. */
  name: string;
  unitCode: string;
  /** Price of ONE unit, integer minor units, from the variant row. */
  priceMinor: number;
  stock: StockState;
}

export type LookupEntry =
  | { kind: "found"; itemIndex: number; itemText: string; info: ItemInfo }
  | { kind: "choose"; itemIndex: number; itemText: string; options: ItemInfo[] }
  | { kind: "not_found"; itemIndex: number; itemText: string };

export interface Lookup {
  currency: string | null;
  entries: LookupEntry[];
  /** The shop has more matchable variants than were loaded: a `not_found` may be wrong. */
  catalogTruncated: boolean;
}

export function stockStateOf(v: Pick<MatchVariant, "counted" | "available">): StockState {
  if (!v.counted) return "unknown";
  return v.available > 0 ? "in_stock" : "out_of_stock";
}

const infoOf = (v: MatchVariant): ItemInfo => ({
  name: labelOf(v),
  unitCode: v.unitCode,
  priceMinor: v.priceMinor,
  stock: stockStateOf(v),
});

export function lookupItems(
  variants: readonly MatchVariant[],
  items: readonly ItemInput[],
  opts: { currency: string | null; truncated?: boolean },
): Lookup {
  const entries: LookupEntry[] = items.map((item, itemIndex): LookupEntry => {
    const base = { itemIndex, itemText: item.name_text };
    const m = matchItem(item.name_text, variants);
    if (m.kind === "none") return { kind: "not_found", ...base };
    if (m.kind === "ambiguous")
      return { kind: "choose", ...base, options: m.options.map((o) => infoOf(o.variant)) };
    return { kind: "found", ...base, info: infoOf(m.best.variant) };
  });
  return { currency: opts.currency, entries, catalogTruncated: opts.truncated === true };
}
