import { matchItem } from "./matcher.js";
import type { MatchVariant } from "./matcher.js";
import { labelOf, quoteLine, sumMinor } from "./quote.js";
import type { LineIssue, QuotedLine } from "./quote.js";

/** One thing the customer said, in their own words (the `items` of `extraction_v1`). */
export interface ItemInput {
  name_text: string;
  quantity: number | null;
  unit: string | null;
}

export interface ChoiceOption {
  variantId: string;
  label: string;
  priceMinor: number;
  unitCode: string;
}

/**
 * A question the backend needs answered. Facts only, no customer text: the reply (phase 28) is written in the customer's language from
 * these facts. `itemIndex` is the position in the extracted items.
 */
export type Clarification =
  | { kind: "choose_variant"; itemIndex: number; itemText: string; options: ChoiceOption[] }
  | { kind: "item_not_found"; itemIndex: number; itemText: string }
  | {
      kind: "quantity_missing";
      itemIndex: number;
      itemText: string;
      variantId: string;
      minQuantity: number;
      quantityStep: number;
      unitCode: string;
    }
  | {
      kind: "quantity_invalid";
      itemIndex: number;
      itemText: string;
      variantId: string;
      minQuantity: number;
      quantityStep: number;
      unitCode: string;
    }
  | {
      kind: "out_of_stock";
      itemIndex: number;
      itemText: string;
      variantId: string;
      available: number;
    }
  | { kind: "stock_unknown"; itemIndex: number; itemText: string; variantId: string };

export interface ResolvedLine {
  itemIndex: number;
  itemText: string;
  /** Set only when the line is fully valid (matched, quantity ok, in stock). */
  line: QuotedLine | null;
}

export interface Resolution {
  currency: string | null;
  lines: ResolvedLine[];
  clarifications: Clarification[];
  /** At least one item and nothing left to ask. Even then NOTHING is confirmed: the customer confirms the summary (docs/02 section 14 stage 5). */
  complete: boolean;
  /** Sum of the valid lines only; null when there is none. */
  subtotalMinor: number | null;
  /** The shop has more matchable variants than were loaded: a `item_not_found` may be wrong. */
  catalogTruncated: boolean;
}

const issueKind = (
  i: LineIssue,
): "quantity_missing" | "quantity_invalid" | "out_of_stock" | "stock_unknown" =>
  i === "quantity_missing"
    ? "quantity_missing"
    : i === "below_minimum" || i === "bad_step"
      ? "quantity_invalid"
      : i;

/**
 * Stage 3 and 4 for the items of one message (docs/02 section 14), PURE over the rows it is given: match each item, then price and
 * stock-check the match. Whatever is not clear becomes a `Clarification`; nothing is guessed, no stock is promised, no price comes from text.
 */
export function resolveItems(
  variants: readonly MatchVariant[],
  items: readonly ItemInput[],
  opts: { currency: string | null; truncated?: boolean },
): Resolution {
  const lines: ResolvedLine[] = [];
  const clarifications: Clarification[] = [];
  items.forEach((item, itemIndex) => {
    const base = { itemIndex, itemText: item.name_text };
    const m = matchItem(item.name_text, variants);
    if (m.kind === "none") {
      lines.push({ itemIndex, itemText: item.name_text, line: null });
      clarifications.push({ kind: "item_not_found", ...base });
      return;
    }
    if (m.kind === "ambiguous") {
      lines.push({ itemIndex, itemText: item.name_text, line: null });
      clarifications.push({
        kind: "choose_variant",
        ...base,
        options: m.options.map((o) => ({
          variantId: o.variant.variantId,
          label: labelOf(o.variant),
          priceMinor: o.variant.priceMinor,
          unitCode: o.variant.unitCode,
        })),
      });
      return;
    }
    const v = m.best.variant;
    const r = quoteLine(v, item.quantity);
    if (r.ok) {
      lines.push({ itemIndex, itemText: item.name_text, line: r.line });
      return;
    }
    lines.push({ itemIndex, itemText: item.name_text, line: null });
    const kind = issueKind(r.issue);
    if (kind === "out_of_stock")
      clarifications.push({ kind, ...base, variantId: v.variantId, available: r.available ?? 0 });
    else if (kind === "stock_unknown")
      clarifications.push({ kind, ...base, variantId: v.variantId });
    else
      clarifications.push({
        kind,
        ...base,
        variantId: v.variantId,
        minQuantity: v.minQuantity,
        quantityStep: v.quantityStep,
        unitCode: v.unitCode,
      });
  });
  const ok = lines.flatMap((l) => (l.line ? [l.line] : []));
  return {
    currency: opts.currency,
    lines,
    clarifications,
    complete: items.length > 0 && clarifications.length === 0,
    subtotalMinor: ok.length > 0 ? sumMinor(ok) : null,
    catalogTruncated: opts.truncated === true,
  };
}
