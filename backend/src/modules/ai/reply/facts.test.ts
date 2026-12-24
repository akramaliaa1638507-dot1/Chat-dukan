import { describe, expect, it } from "vitest";
import {
  amountText,
  buildItemInfoFacts,
  buildReplyFacts,
  buildShopInfoFacts,
  MAX_INFO_ENTRIES,
  MAX_QUESTIONS,
  toPromptFacts,
} from "./facts.js";
import type { Lookup, Resolution } from "../matching/index.js";
import type { ContextCheck } from "../validation/index.js";

const line = {
  variantId: "v1",
  productId: "p1",
  name: "Sugar 1kg",
  unitCode: "kg",
  quantity: 2,
  unitPriceMinor: 15000,
  lineTotalMinor: 30000,
  available: 50,
};
const res = (over: Partial<Resolution> = {}): Resolution => ({
  currency: "PKR",
  lines: [{ itemIndex: 0, itemText: "cheeni", line }],
  clarifications: [],
  complete: true,
  subtotalMinor: 30000,
  catalogTruncated: false,
  ...over,
});
const address = {
  complete: true,
  missing: [],
  tooShort: [],
  tooLong: [],
} as ContextCheck["address"];
const ctx = (over: Partial<ContextCheck> = {}): ContextCheck => ({
  address,
  delivery: { covered: true, via: ["own_riders"], codPossible: true },
  payments: ["cash_on_delivery"],
  clarifications: [],
  handover: false,
  ready: true,
  ...over,
});

describe("buildReplyFacts", () => {
  it("is a hand-over when stage 4 did not run", () => {
    expect(buildReplyFacts(res(), null)).toEqual({ mode: "handover", reason: "no_context" });
  });
  it("is a hand-over when the shop cannot deliver or has no way to pay, even with open questions", () => {
    const noDelivery = ctx({
      handover: true,
      ready: false,
      clarifications: [{ kind: "no_delivery_method" }],
    });
    expect(
      buildReplyFacts(
        res({
          clarifications: [{ kind: "item_not_found", itemIndex: 0, itemText: "x" }],
          complete: false,
        }),
        noDelivery,
      ),
    ).toEqual({ mode: "handover", reason: "no_delivery_method" });
    const noPay = ctx({
      handover: true,
      ready: false,
      clarifications: [{ kind: "no_payment_method", reason: "cod_not_allowed" }],
    });
    expect(buildReplyFacts(res(), noPay)).toEqual({
      mode: "handover",
      reason: "no_payment_method",
    });
  });
  it("asks the item questions first, then the address questions", () => {
    const r = res({
      complete: false,
      clarifications: [{ kind: "item_not_found", itemIndex: 0, itemText: "zzz" }],
    });
    const c = ctx({
      ready: false,
      clarifications: [{ kind: "address_missing", fields: ["city", "line1"] }],
    });
    const f = buildReplyFacts(r, c);
    expect(f.mode).toBe("clarify");
    if (f.mode !== "clarify") return;
    expect(f.questions.map((q) => q.kind)).toEqual(["item_not_found", "address_missing"]);
    expect(f.moreQuestions).toBe(false);
    expect(f.currency).toBe("PKR");
  });
  it("asks at most MAX_QUESTIONS at once and says more will follow", () => {
    const many = Array.from({ length: MAX_QUESTIONS + 2 }, (_, i) => ({
      kind: "item_not_found" as const,
      itemIndex: i,
      itemText: `x${i}`,
    }));
    const f = buildReplyFacts(
      res({ complete: false, clarifications: many }),
      ctx({ ready: false }),
    );
    expect(f.mode === "clarify" && f.questions.length).toBe(MAX_QUESTIONS);
    expect(f.mode === "clarify" && f.moreQuestions).toBe(true);
  });
  it("asks what the customer wants when no item was named at all (before the address questions)", () => {
    const f = buildReplyFacts(
      res({ lines: [], complete: false, subtotalMinor: null }),
      ctx({
        ready: false,
        clarifications: [{ kind: "address_missing", fields: ["city", "line1"] }],
      }),
    );
    expect(f.mode === "clarify" && f.questions.map((q) => q.kind)).toEqual([
      "items_missing",
      "address_missing",
    ]);
    expect(toPromptFacts(f)!["questions"]).toEqual([
      { kind: "items_missing" },
      { kind: "address_missing", fields: ["city", "line1"] },
    ]);
  });
  it("is a summary to confirm only when items are complete and the context is ready", () => {
    const f = buildReplyFacts(res(), ctx());
    expect(f).toEqual({
      mode: "confirm_summary",
      currency: "PKR",
      subtotalMinor: 30000,
      payments: ["cash_on_delivery"],
      lines: [
        {
          name: "Sugar 1kg",
          quantity: 2,
          unitCode: "kg",
          unitPriceMinor: 15000,
          lineTotalMinor: 30000,
        },
      ],
    });
  });
  it("falls back to a hand-over when nothing is open and nothing is ready (never an empty reply)", () => {
    expect(buildReplyFacts(res({ currency: null }), ctx())).toEqual({
      mode: "handover",
      reason: "nothing_to_say",
    });
  });
});

describe("amountText", () => {
  it("writes integer minor units as a plain decimal of the currency", () => {
    expect(amountText(125050, "PKR")).toBe("1250.50");
    expect(amountText(5, "PKR")).toBe("0.05");
    expect(amountText(0, "USD")).toBe("0.00");
  });
  it("refuses an unknown currency, a negative amount and a fraction", () => {
    expect(amountText(100, "XXX")).toBeNull();
    expect(amountText(-1, "PKR")).toBeNull();
    expect(amountText(1.5, "PKR")).toBeNull();
  });
});

describe("toPromptFacts", () => {
  it("writes a summary with plain amounts and no ids", () => {
    const v = toPromptFacts(buildReplyFacts(res(), ctx()))!;
    expect(v).toEqual({
      mode: "confirm_summary",
      currency: "PKR",
      subtotal: "300.00",
      payments: ["cash_on_delivery"],
      lines: [
        { name: "Sugar 1kg", quantity: 2, unit: "kg", unit_price: "150.00", line_total: "300.00" },
      ],
    });
    expect(JSON.stringify(v)).not.toMatch(/variantId|productId|v1|p1/);
  });
  it("writes questions as facts: options with prices, minimum and step, stock, city", () => {
    const qs = [
      {
        kind: "choose_variant" as const,
        itemIndex: 0,
        itemText: "shirt",
        options: [{ variantId: "a", label: "Shirt M", priceMinor: 120000, unitCode: "pc" }],
      },
      {
        kind: "quantity_invalid" as const,
        itemIndex: 1,
        itemText: "rice",
        variantId: "b",
        minQuantity: 0.5,
        quantityStep: 0.5,
        unitCode: "kg",
      },
      {
        kind: "out_of_stock" as const,
        itemIndex: 2,
        itemText: "oil",
        variantId: "c",
        available: 3,
      },
    ];
    const v = toPromptFacts({
      mode: "clarify",
      currency: "PKR",
      questions: [...qs, { kind: "delivery_not_covered", city: "Quetta" }],
      moreQuestions: false,
    })!;
    expect(v["questions"]).toEqual([
      {
        kind: "choose_variant",
        item: "shirt",
        options: [{ label: "Shirt M", price: "1200.00", unit: "pc" }],
      },
      { kind: "quantity_invalid", item: "rice", minimum: 0.5, step: 0.5, unit: "kg" },
      { kind: "out_of_stock", item: "oil", available: 3 },
      { kind: "delivery_not_covered", city: "Quetta" },
    ]);
  });
  it("is null when a price cannot be written (no currency) and for a hand-over", () => {
    const withPrice = {
      kind: "choose_variant" as const,
      itemIndex: 0,
      itemText: "s",
      options: [{ variantId: "a", label: "S", priceMinor: 100, unitCode: "pc" }],
    };
    expect(
      toPromptFacts({
        mode: "clarify",
        currency: null,
        questions: [withPrice],
        moreQuestions: false,
      }),
    ).toBeNull();
    expect(
      toPromptFacts({
        mode: "clarify",
        currency: null,
        questions: [{ kind: "address_missing", fields: ["city"] }],
        moreQuestions: false,
      }),
    ).not.toBeNull();
    expect(toPromptFacts({ mode: "handover", reason: "no_context" })).toBeNull();
  });
});

const found = (i: number, stock: "in_stock" | "out_of_stock" | "unknown" = "in_stock") => ({
  kind: "found" as const,
  itemIndex: i,
  itemText: `it${i}`,
  info: { name: `Sugar ${i}`, unitCode: "kg", priceMinor: 15000, stock },
});
const look = (entries: Lookup["entries"], currency: string | null = "PKR"): Lookup => ({
  currency,
  entries,
  catalogTruncated: false,
});

describe("buildItemInfoFacts (phase 28B-3)", () => {
  it("asks which item when none was named", () => {
    expect(buildItemInfoFacts(look([]), "price")).toEqual({
      mode: "clarify",
      currency: "PKR",
      questions: [{ kind: "items_missing" }],
      moreQuestions: false,
    });
  });
  it("keeps the focus and the entries, and cuts at MAX_INFO_ENTRIES with a flag", () => {
    const f = buildItemInfoFacts(
      look(Array.from({ length: MAX_INFO_ENTRIES + 2 }, (_, i) => found(i))),
      "stock",
    );
    expect(f.mode === "item_info" && f.focus).toBe("stock");
    expect(f.mode === "item_info" && f.entries.length).toBe(MAX_INFO_ENTRIES);
    expect(f.mode === "item_info" && f.moreEntries).toBe(true);
  });
  it("carries no id and no item position", () => {
    expect(JSON.stringify(buildItemInfoFacts(look([found(0)]), "price"))).not.toMatch(
      /itemIndex|variantId|productId/,
    );
  });
  it("is written for the model with plain prices and a stock state, never a stock number", () => {
    const f = buildItemInfoFacts(
      look([
        found(0),
        {
          kind: "choose",
          itemIndex: 1,
          itemText: "shirt",
          options: [{ name: "Shirt M", unitCode: "pc", priceMinor: 120000, stock: "out_of_stock" }],
        },
        { kind: "not_found", itemIndex: 2, itemText: "laptop" },
      ]),
      "product",
    );
    expect(toPromptFacts(f)).toEqual({
      mode: "item_info",
      focus: "product",
      currency: "PKR",
      more_entries: false,
      entries: [
        {
          kind: "found",
          item: "it0",
          name: "Sugar 0",
          unit: "kg",
          price: "150.00",
          stock: "in_stock",
        },
        {
          kind: "choose",
          item: "shirt",
          options: [{ label: "Shirt M", unit: "pc", price: "1200.00", stock: "out_of_stock" }],
        },
        { kind: "not_found", item: "laptop" },
      ],
    });
  });
  it("is null when a price cannot be written (no currency), but a not_found alone is fine", () => {
    expect(toPromptFacts(buildItemInfoFacts(look([found(0)], null), "price"))).toBeNull();
    expect(
      toPromptFacts(
        buildItemInfoFacts(
          look([{ kind: "not_found", itemIndex: 0, itemText: "x" }], null),
          "price",
        ),
      ),
    ).not.toBeNull();
  });
});

describe("buildShopInfoFacts (phase 28B-3)", () => {
  it("is a hand-over when stage 4 did not run, when the shop cannot deliver and when it has no way to pay", () => {
    expect(buildShopInfoFacts("delivery", null, "Karachi")).toEqual({
      mode: "handover",
      reason: "no_context",
    });
    expect(
      buildShopInfoFacts(
        "delivery",
        ctx({
          handover: true,
          ready: false,
          delivery: null,
          clarifications: [{ kind: "no_delivery_method" }],
        }),
        "Karachi",
      ),
    ).toEqual({ mode: "handover", reason: "no_delivery_method" });
    expect(
      buildShopInfoFacts(
        "payment",
        ctx({
          handover: true,
          ready: false,
          clarifications: [{ kind: "no_payment_method", reason: "cod_not_allowed" }],
        }),
        "Karachi",
      ),
    ).toEqual({ mode: "handover", reason: "no_payment_method" });
  });
  it("needs the city: without a usable city the facts say city_needed and carry no city and no payments", () => {
    expect(buildShopInfoFacts("delivery", ctx({ delivery: null, payments: [] }), null)).toEqual({
      mode: "shop_info",
      topic: "delivery",
      city: null,
      delivery: "city_needed",
      payments: [],
    });
    expect(buildShopInfoFacts("payment", ctx(), "   ")).toMatchObject({
      delivery: "city_needed",
      city: null,
    });
  });
  it("says not_covered with the city, and covered with the city and the payment methods", () => {
    expect(
      buildShopInfoFacts(
        "delivery",
        ctx({ delivery: { covered: false, via: [], codPossible: false }, payments: [] }),
        " Quetta ",
      ),
    ).toEqual({
      mode: "shop_info",
      topic: "delivery",
      city: "Quetta",
      delivery: "not_covered",
      payments: [],
    });
    expect(buildShopInfoFacts("payment", ctx(), "Karachi")).toEqual({
      mode: "shop_info",
      topic: "payment",
      city: "Karachi",
      delivery: "covered",
      payments: ["cash_on_delivery"],
    });
  });
  it("is written for the model without payments unless the city is covered, and a greeting is only its mode", () => {
    expect(
      toPromptFacts(
        buildShopInfoFacts(
          "delivery",
          ctx({ delivery: { covered: false, via: [], codPossible: false }, payments: [] }),
          "Quetta",
        ),
      ),
    ).toEqual({ mode: "shop_info", topic: "delivery", delivery: "not_covered", city: "Quetta" });
    expect(toPromptFacts(buildShopInfoFacts("payment", ctx(), "Karachi"))).toEqual({
      mode: "shop_info",
      topic: "payment",
      delivery: "covered",
      city: "Karachi",
      payments: ["cash_on_delivery"],
    });
    expect(toPromptFacts({ mode: "greeting" })).toEqual({ mode: "greeting" });
  });
});
