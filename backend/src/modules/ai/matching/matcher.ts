import { foldForMatch, similarityMilli } from "./score.js";

/**
 * Product and variant matching (phase 27-1, docs/02 section 14 stage 3). PURE: it gets the shop's matchable variants and one piece of
 * customer text and returns candidates with a score. The decision is ours, never the model's: a clear winner is `matched`; several close
 * candidates (or a product whose variants all fit equally, like sizes) are `ambiguous`, which becomes a question to the customer;
 * nothing close is `none`. Prices, stock and units come from the database rows, never from text.
 */
export interface MatchVariant {
  variantId: string;
  productId: string;
  productName: string;
  variantName: string;
  sku: string | null;
  /** Words of the shop glossary for the whole product plus the ones for this variant only. */
  aliases: readonly string[];
  priceMinor: number;
  unitCode: string;
  quantityStep: number;
  minQuantity: number;
  /** The variant has a stock row. When false the stock is UNKNOWN, not zero and not unlimited. */
  counted: boolean;
  available: number;
}

export type MatchVia = "sku" | "name" | "alias";
export interface Scored {
  variant: MatchVariant;
  scoreMilli: number;
  via: MatchVia;
}
export type MatchDecision =
  { kind: "matched"; best: Scored } | { kind: "ambiguous"; options: Scored[] } | { kind: "none" };

/** At or over this a candidate can win. */
export const MATCH_MIN_MILLI = 700;
/** The winner must beat the second candidate by this much, or the customer is asked. */
export const MATCH_GAP_MILLI = 150;
/** Under this a candidate is not even offered as a choice. */
export const OFFER_MIN_MILLI = 450;
export const MAX_OPTIONS = 5;

const fold = foldForMatch;
const differs = (a: string, b: string): boolean => fold(a) !== fold(b);

/** The best score of one variant against the query, and which kind of text gave it. */
export function scoreVariant(queryFolded: string, v: MatchVariant): Scored {
  let best: Scored = { variant: v, scoreMilli: 0, via: "name" };
  const consider = (text: string, via: MatchVia): void => {
    const s = similarityMilli(queryFolded, fold(text));
    if (s > best.scoreMilli) best = { variant: v, scoreMilli: s, via };
  };
  if (v.sku !== null && fold(v.sku) !== "" && fold(v.sku) === queryFolded)
    best = { variant: v, scoreMilli: 1000, via: "sku" };
  consider(v.productName, "name");
  if (v.variantName.trim() !== "" && differs(v.variantName, v.productName))
    consider(`${v.productName} ${v.variantName}`, "name");
  for (const a of v.aliases) consider(a, "alias");
  return best;
}

export function matchItem(text: string, variants: readonly MatchVariant[]): MatchDecision {
  const q = fold(text);
  if (q === "" || variants.length === 0) return { kind: "none" };
  const scored = variants
    .map((v) => scoreVariant(q, v))
    .filter((s) => s.scoreMilli >= OFFER_MIN_MILLI)
    // Best first; a tie is broken by id so the same catalog always gives the same order.
    .sort(
      (a, b) => b.scoreMilli - a.scoreMilli || (a.variant.variantId < b.variant.variantId ? -1 : 1),
    );
  const top = scored[0];
  if (!top) return { kind: "none" };
  const second = scored[1];
  if (
    top.scoreMilli >= MATCH_MIN_MILLI &&
    (!second || top.scoreMilli - second.scoreMilli >= MATCH_GAP_MILLI)
  )
    return { kind: "matched", best: top };
  return { kind: "ambiguous", options: scored.slice(0, MAX_OPTIONS) };
}
