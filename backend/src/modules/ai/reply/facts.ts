import { getCurrency } from "@chatdukan/shared";
import type { Clarification, Lookup, Resolution, StockState } from "../matching/index.js";
import type { ContextCheck, ContextClarification, PaymentMethod } from "../validation/index.js";

/**
 * The FACTS a customer reply is written from (phase 28A, docs/02 section 14 stage 5 and 7). PURE. The backend decides WHAT to say
 * (ask these questions, show this summary, hand over to a person); the model only decides HOW to say it, in the customer's language.
 * Nothing here comes from the model. `moreQuestions` tells the writer that others will follow: at most `MAX_QUESTIONS` are asked at once.
 */
export const MAX_QUESTIONS = 5;

/** `items_missing`: the customer wants to order but named nothing we can look up; ask what they want. */
export type ReplyQuestion = Clarification | ContextClarification | { kind: "items_missing" };

export interface SummaryLine {
  name: string;
  quantity: number;
  unitCode: string;
  unitPriceMinor: number;
  lineTotalMinor: number;
}

export type HandoverReason =
  | "no_delivery_method"
  | "no_payment_method"
  | "no_context"
  | "nothing_to_say"
  | "human_request"
  | "intent_not_handled"
  | "extraction_failed"
  | "no_shop"
  /** Phase 28B-3: there is no order table yet, so a question about an order is answered by a person. */
  | "order_status_unavailable"
  /** Phase 28B-3: the pipeline was built without the lookup service. */
  | "no_lookup";

/** At most this many items are answered in one reply; more is `moreEntries`. */
export const MAX_INFO_ENTRIES = 5;
/** What the customer asked about: the product, its price or its stock. */
export type InfoFocus = "product" | "price" | "stock";
/** One thing a shop sells, as a customer may be told: the price of ONE unit and a stock STATE (never the stock number). */
export interface InfoItem {
  name: string;
  unitCode: string;
  priceMinor: number;
  stock: StockState;
}
export type InfoEntry =
  | { kind: "found"; itemText: string; item: InfoItem }
  | { kind: "choose"; itemText: string; options: InfoItem[] }
  | { kind: "not_found"; itemText: string };
export type ShopInfoTopic = "delivery" | "payment";
/** `city_needed`: the city is not known (or not usable), so nothing can be said about delivery or payment yet. */
export type DeliveryState = "covered" | "not_covered" | "city_needed";

export type ReplyFacts =
  | { mode: "clarify"; currency: string | null; questions: ReplyQuestion[]; moreQuestions: boolean }
  /** Everything is valid. Still NOT a confirmation: the customer must say yes to this summary (stage 5). The delivery charge is not part of it yet. */
  | {
      mode: "confirm_summary";
      currency: string;
      lines: SummaryLine[];
      subtotalMinor: number;
      payments: PaymentMethod[];
    }
  /** A person of the shop must look. The text is fixed (no AI call). */
  | { mode: "handover"; reason: HandoverReason }
  /** A greeting: no data, the reply welcomes the customer and asks how the shop can help (phase 28B-3). */
  | { mode: "greeting" }
  /** A question about what the shop sells: price and stock state of what the customer named (phase 28B-3). Promises nothing. */
  | {
      mode: "item_info";
      focus: InfoFocus;
      currency: string | null;
      entries: InfoEntry[];
      moreEntries: boolean;
    }
  /** A question about delivery or payment (phase 28B-3). `payments` is only meaningful when `delivery` is `covered`. */
  | {
      mode: "shop_info";
      topic: ShopInfoTopic;
      city: string | null;
      delivery: DeliveryState;
      payments: PaymentMethod[];
    };

/**
 * Decides the mode of the next reply from the results of stages 3 and 4. Order of questions: items first, then address, delivery, payment.
 * A shop that cannot deliver or has no way to pay is a hand-over, whatever else is open. No context means the caller did not run stage 4:
 * the safe answer is a hand-over, never a guess.
 */
export function buildReplyFacts(resolution: Resolution, context: ContextCheck | null): ReplyFacts {
  if (context === null) return { mode: "handover", reason: "no_context" };
  if (context.handover) {
    const noDelivery = context.clarifications.some((c) => c.kind === "no_delivery_method");
    return { mode: "handover", reason: noDelivery ? "no_delivery_method" : "no_payment_method" };
  }
  const nothingNamed: ReplyQuestion[] =
    resolution.lines.length === 0 && resolution.clarifications.length === 0
      ? [{ kind: "items_missing" }]
      : [];
  const all: ReplyQuestion[] = [
    ...nothingNamed,
    ...resolution.clarifications,
    ...context.clarifications,
  ];
  if (all.length > 0)
    return {
      mode: "clarify",
      currency: resolution.currency,
      questions: all.slice(0, MAX_QUESTIONS),
      moreQuestions: all.length > MAX_QUESTIONS,
    };
  const lines: SummaryLine[] = resolution.lines.flatMap((l) =>
    l.line
      ? [
          {
            name: l.line.name,
            quantity: l.line.quantity,
            unitCode: l.line.unitCode,
            unitPriceMinor: l.line.unitPriceMinor,
            lineTotalMinor: l.line.lineTotalMinor,
          },
        ]
      : [],
  );
  if (
    resolution.complete &&
    context.ready &&
    resolution.currency !== null &&
    resolution.subtotalMinor !== null &&
    lines.length > 0
  ) {
    return {
      mode: "confirm_summary",
      currency: resolution.currency,
      lines,
      subtotalMinor: resolution.subtotalMinor,
      payments: context.payments,
    };
  }
  return { mode: "handover", reason: "nothing_to_say" };
}

/**
 * Facts for a question about an item (price, stock, "do you have"). No item named means we ask which one (the same question as an
 * order that names nothing). Items past `MAX_INFO_ENTRIES` are cut and `moreEntries` says so. The stock NUMBER never leaves the backend.
 */
export function buildItemInfoFacts(lookup: Lookup, focus: InfoFocus): ReplyFacts {
  if (lookup.entries.length === 0)
    return {
      mode: "clarify",
      currency: lookup.currency,
      questions: [{ kind: "items_missing" }],
      moreQuestions: false,
    };
  const entries: InfoEntry[] = lookup.entries.slice(0, MAX_INFO_ENTRIES).map((e): InfoEntry => {
    if (e.kind === "found") return { kind: "found", itemText: e.itemText, item: { ...e.info } };
    if (e.kind === "choose")
      return { kind: "choose", itemText: e.itemText, options: e.options.map((o) => ({ ...o })) };
    return { kind: "not_found", itemText: e.itemText };
  });
  return {
    mode: "item_info",
    focus,
    currency: lookup.currency,
    entries,
    moreEntries: lookup.entries.length > MAX_INFO_ENTRIES,
  };
}

/**
 * Facts for a question about delivery or payment, from the same stage 4 check an order uses. A shop that cannot deliver or has no way
 * to pay is a hand-over (a person must answer), as in an order. Without a usable city nothing is said about delivery or payment: the
 * facts say `city_needed` and the reply asks for the city. `city` is the customer's own saved text, defanged before the model sees it.
 */
export function buildShopInfoFacts(
  topic: ShopInfoTopic,
  context: ContextCheck | null,
  city: string | null,
): ReplyFacts {
  if (context === null) return { mode: "handover", reason: "no_context" };
  if (context.handover) {
    const noDelivery = context.clarifications.some((c) => c.kind === "no_delivery_method");
    return { mode: "handover", reason: noDelivery ? "no_delivery_method" : "no_payment_method" };
  }
  const trimmed = (city ?? "").replace(/\s+/g, " ").trim();
  if (context.delivery === null || trimmed === "")
    return { mode: "shop_info", topic, city: null, delivery: "city_needed", payments: [] };
  if (!context.delivery.covered)
    return { mode: "shop_info", topic, city: trimmed, delivery: "not_covered", payments: [] };
  return {
    mode: "shop_info",
    topic,
    city: trimmed,
    delivery: "covered",
    payments: [...context.payments],
  };
}

/** Integer minor units to a plain decimal text of the currency (no grouping, no symbol): 125050 PKR gives "1250.50". Null for an unknown currency or a bad amount. */
export function amountText(minor: number, currency: string): string | null {
  const c = getCurrency(currency);
  if (!c || !Number.isSafeInteger(minor) || minor < 0) return null;
  const m = c.minorUnit;
  const s = String(minor);
  if (m === 0) return s;
  const p = s.padStart(m + 1, "0");
  return `${p.slice(0, -m)}.${p.slice(-m)}`;
}

export type PromptFacts = Record<string, unknown>;

/**
 * The facts as the model sees them: snake case, money already written as plain decimal text, no ids, no item positions. The verifier
 * builds its list of allowed numbers from THIS object, so what the model may say and what it was told can never differ.
 * Null when the facts cannot be written safely (unknown currency, or a price with no currency): the caller then uses the fixed text.
 */
export function toPromptFacts(f: ReplyFacts): PromptFacts | null {
  if (f.mode === "handover") return null;
  let bad = false;
  const money = (n: number, cur: string | null): string => {
    const t = cur === null ? null : amountText(n, cur);
    if (t === null) {
      bad = true;
      return "";
    }
    return t;
  };
  if (f.mode === "confirm_summary") {
    const view: PromptFacts = {
      mode: f.mode,
      currency: f.currency,
      lines: f.lines.map((l) => ({
        name: l.name,
        quantity: l.quantity,
        unit: l.unitCode,
        unit_price: money(l.unitPriceMinor, f.currency),
        line_total: money(l.lineTotalMinor, f.currency),
      })),
      subtotal: money(f.subtotalMinor, f.currency),
      payments: [...f.payments],
    };
    return bad ? null : view;
  }
  if (f.mode === "greeting") return { mode: f.mode };
  if (f.mode === "item_info") {
    const item = (i: InfoItem): Record<string, unknown> => ({
      name: i.name,
      unit: i.unitCode,
      price: money(i.priceMinor, f.currency),
      stock: i.stock,
    });
    const entries = f.entries.map((e): Record<string, unknown> => {
      if (e.kind === "found") return { kind: e.kind, item: e.itemText, ...item(e.item) };
      if (e.kind === "choose")
        return {
          kind: e.kind,
          item: e.itemText,
          options: e.options.map((o) => ({
            label: o.name,
            unit: o.unitCode,
            price: money(o.priceMinor, f.currency),
            stock: o.stock,
          })),
        };
      return { kind: e.kind, item: e.itemText };
    });
    const view: PromptFacts = {
      mode: f.mode,
      focus: f.focus,
      currency: f.currency,
      entries,
      more_entries: f.moreEntries,
    };
    return bad ? null : view;
  }
  if (f.mode === "shop_info") {
    const view: PromptFacts = {
      mode: f.mode,
      topic: f.topic,
      delivery: f.delivery,
      ...(f.city !== null ? { city: f.city } : {}),
      ...(f.delivery === "covered" ? { payments: [...f.payments] } : {}),
    };
    return view;
  }
  const questions = f.questions.map((q): Record<string, unknown> => {
    switch (q.kind) {
      case "choose_variant":
        return {
          kind: q.kind,
          item: q.itemText,
          options: q.options.map((o) => ({
            label: o.label,
            price: money(o.priceMinor, f.currency),
            unit: o.unitCode,
          })),
        };
      case "item_not_found":
        return { kind: q.kind, item: q.itemText };
      case "quantity_missing":
      case "quantity_invalid":
        return {
          kind: q.kind,
          item: q.itemText,
          minimum: q.minQuantity,
          step: q.quantityStep,
          unit: q.unitCode,
        };
      case "out_of_stock":
        return { kind: q.kind, item: q.itemText, available: q.available };
      case "stock_unknown":
        return { kind: q.kind, item: q.itemText };
      case "address_missing":
      case "address_too_short":
        return { kind: q.kind, fields: [...q.fields] };
      case "address_too_long":
        return { kind: q.kind, fields: [...q.fields] };
      case "delivery_not_covered":
        return { kind: q.kind, city: q.city };
      case "items_missing":
      case "no_delivery_method":
        return { kind: q.kind };
      case "no_payment_method":
        return { kind: q.kind, reason: q.reason };
    }
  });
  const view: PromptFacts = {
    mode: f.mode,
    currency: f.currency,
    questions,
    more_questions: f.moreQuestions,
  };
  return bad ? null : view;
}
