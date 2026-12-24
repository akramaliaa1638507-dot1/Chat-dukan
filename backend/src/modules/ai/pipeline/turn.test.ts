import { describe, expect, it } from "vitest";
import { runReplyTurn } from "./turn.js";
import type { TurnDeps } from "./turn.js";
import { FALLBACK_TEXT } from "../reply/index.js";
import type { AiGateway, GatewayOutcome, PromptCallInput } from "../gateway/index.js";
import type { Extraction } from "../understanding/index.js";
import type { Lookup, Resolution } from "../matching/index.js";
import type { ContextCheck } from "../validation/index.js";

const SHOP = "22222222-2222-4222-8222-222222222222";
const CTX = {
  scope: "shop",
  agentKind: "customer_chat",
  agentId: "11111111-1111-4111-8111-111111111111",
  shopId: SHOP,
  correlationId: "c-1",
} as const;
const ex = (over: Partial<Extraction> = {}): Extraction => ({
  intent: "order",
  confidence_milli: 900,
  language: "en",
  items: [{ name_text: "sugar", quantity: 2, unit: "kg" }],
  address_fragments: [],
  needs_clarification: false,
  ...over,
});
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
const resolved = (over: Partial<Resolution> = {}): Resolution => ({
  currency: "PKR",
  lines: [{ itemIndex: 0, itemText: "sugar", line }],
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
const ready = (over: Partial<ContextCheck> = {}): ContextCheck => ({
  address,
  delivery: { covered: true, via: ["own_riders"], codPossible: true },
  payments: ["cash_on_delivery"],
  clarifications: [],
  handover: false,
  ready: true,
  ...over,
});

type Out = GatewayOutcome<unknown>;
const okOut = (data: unknown): Out => ({
  ok: true,
  data,
  usage: { input_tokens: 1, output_tokens: 1 },
  costMicro: 1,
  provider: "openai",
  model: "m",
  routeUsed: "primary",
});

function setup(
  o: {
    extraction?: Out | "throw";
    reply?: Out;
    resolution?: Resolution | "throw";
    context?: ContextCheck | null;
    glossary?: TurnDeps["glossary"];
  } = {},
) {
  const calls: PromptCallInput<unknown>[] = [];
  const log: string[] = [];
  const gateway: Pick<AiGateway, "callPrompt"> = {
    callPrompt: async <T>(input: PromptCallInput<T>) => {
      calls.push(input as PromptCallInput<unknown>);
      log.push(input.task);
      if (input.task === "intent_extraction") {
        if (o.extraction === "throw") throw new Error("boom");
        return (o.extraction ?? okOut(ex())) as unknown as GatewayOutcome<T>;
      }
      return (o.reply ?? okOut({ text: "ok" })) as unknown as GatewayOutcome<T>;
    },
  };
  const deps: TurnDeps = {
    gateway,
    matching: {
      resolve: async (shopId, items) => {
        log.push(`resolve:${shopId}:${items.length}`);
        if (o.resolution === "throw") throw new Error("db");
        return o.resolution ?? resolved();
      },
    },
    context: {
      check: async (shopId, draft) => {
        log.push(`check:${shopId}:${JSON.stringify(draft)}`);
        return o.context === undefined ? ready() : o.context;
      },
    },
    ...(o.glossary ? { glossary: o.glossary } : {}),
  };
  return { deps, calls, log };
}

describe("runReplyTurn: an order message", () => {
  it("runs extraction, matching, the address check and the reply, in that order, and returns a summary reply", async () => {
    const { deps, log } = setup({
      reply: okOut({ text: "Sugar 1kg x 2 = 300.00. Cash on delivery. Reply yes to confirm." }),
    });
    const r = await runReplyTurn(deps, {
      ctx: CTX,
      text: "2 kilo sugar",
      address: { city: "Karachi", line1: "House 5 Block C" },
    });
    expect(log).toEqual([
      "intent_extraction",
      `resolve:${SHOP}:1`,
      `check:${SHOP}:{"city":"Karachi","line1":"House 5 Block C"}`,
      "customer_reply",
    ]);
    expect(r).toEqual({
      intent: "order",
      extractionStatus: null,
      mode: "confirm_summary",
      reply: {
        text: "Sugar 1kg x 2 = 300.00. Cash on delivery. Reply yes to confirm.",
        source: "ai",
        needsMerchant: false,
        reason: null,
      },
    });
  });
  it("asks the open questions as facts and checks an empty address when none is known", async () => {
    const { deps, log, calls } = setup({
      resolution: resolved({
        complete: false,
        lines: [{ itemIndex: 0, itemText: "sugar", line: null }],
        clarifications: [{ kind: "item_not_found", itemIndex: 0, itemText: "sugar" }],
        subtotalMinor: null,
      }),
      context: ready({
        ready: false,
        clarifications: [{ kind: "address_missing", fields: ["city", "line1"] }],
      }),
      reply: okOut({ text: "Which sugar do you mean? Please send your city and address." }),
    });
    const r = await runReplyTurn(deps, { ctx: CTX, text: "sugar" });
    expect(log[2]).toBe(`check:${SHOP}:{}`);
    expect(r.mode).toBe("clarify");
    expect(r.reply.source).toBe("ai");
    const user = (calls[calls.length - 1] as PromptCallInput<unknown>).user;
    expect(user).toMatch(/item_not_found/);
    expect(user).toMatch(/address_missing/);
    expect(user).not.toMatch(/<customer_message>/);
  });
  it("asks what the customer wants when the order names nothing", async () => {
    const { deps } = setup({
      extraction: okOut(ex({ items: [], needs_clarification: true })),
      resolution: resolved({ lines: [], complete: false, subtotalMinor: null }),
      context: ready({
        ready: false,
        clarifications: [{ kind: "address_missing", fields: ["city", "line1"] }],
      }),
      reply: okOut({ text: "What would you like to order?" }),
    });
    const r = await runReplyTurn(deps, { ctx: CTX, text: "order karna hai" });
    expect(r.mode).toBe("clarify");
  });
  it("answers in the language of the extraction: Roman Urdu fixed text when the reply is refused", async () => {
    const { deps } = setup({
      extraction: okOut(ex({ language: "roman_ur" })),
      reply: okOut({ text: "Total Rs 999" }),
    });
    const r = await runReplyTurn(deps, { ctx: CTX, text: "2 kilo cheeni" });
    expect(r.reply).toEqual({
      text: FALLBACK_TEXT.roman_ur,
      source: "fixed",
      needsMerchant: true,
      reason: "unsafe_number",
    });
  });
  it("is a hand-over when the shop cannot deliver or has no way to pay", async () => {
    const { deps, calls } = setup({
      context: ready({
        handover: true,
        ready: false,
        clarifications: [{ kind: "no_delivery_method" }],
      }),
    });
    const r = await runReplyTurn(deps, { ctx: CTX, text: "2 kilo sugar" });
    expect(r.mode).toBe("handover");
    expect(r.reply).toEqual({
      text: FALLBACK_TEXT.en,
      source: "fixed",
      needsMerchant: true,
      reason: "handover:no_delivery_method",
    });
    expect(calls.map((c) => c.task)).toEqual(["intent_extraction"]);
  });
  it("is a hand-over when the shop is not found by the address check", async () => {
    const { deps } = setup({ context: null });
    const r = await runReplyTurn(deps, { ctx: CTX, text: "2 kilo sugar" });
    expect(r.reply.reason).toBe("handover:no_context");
  });
  it("passes the glossary to the extraction, and ignores a failing glossary", async () => {
    const a = setup({ glossary: async () => [{ alias: "cheeni", name: "Sugar" }] });
    await runReplyTurn(a.deps, { ctx: CTX, text: "cheeni" });
    expect((a.calls[0] as PromptCallInput<unknown>).user).toMatch(
      /<shop_glossary>\ncheeni = Sugar/,
    );
    const b = setup({
      glossary: async () => {
        throw new Error("db");
      },
    });
    const r = await runReplyTurn(b.deps, { ctx: CTX, text: "cheeni" });
    expect(r.extractionStatus).toBeNull();
    expect((b.calls[0] as PromptCallInput<unknown>).user).not.toMatch(/shop_glossary/);
  });
});

describe("runReplyTurn: everything that is not an order", () => {
  it("hands a complaint or a request for a person over, with no matching and no reply call", async () => {
    for (const intent of ["complaint", "human_request"] as const) {
      const { deps, log } = setup({ extraction: okOut(ex({ intent, items: [] })) });
      const r = await runReplyTurn(deps, { ctx: CTX, text: "x" });
      expect(r.intent).toBe(intent);
      expect(r.mode).toBe("handover");
      expect(r.reply).toEqual({
        text: FALLBACK_TEXT.en,
        source: "fixed",
        needsMerchant: true,
        reason: "handover:human_request",
      });
      expect(log).toEqual(["intent_extraction"]);
    }
  });
  it("hands the intents without a reply over, including the customer's yes and a cancellation", async () => {
    for (const intent of ["confirmation", "cancellation", "other", "unclear"] as const) {
      const { deps, log } = setup({ extraction: okOut(ex({ intent, items: [] })) });
      const r = await runReplyTurn(deps, { ctx: CTX, text: "x" });
      expect(r.reply.reason).toBe("handover:intent_not_handled");
      expect(r.reply.needsMerchant).toBe(true);
      expect(log).toEqual(["intent_extraction"]);
    }
  });
  it("hands a question about an order over (there is no order table yet), with no lookup", async () => {
    const { deps, log } = setup({ extraction: okOut(ex({ intent: "order_status", items: [] })) });
    const r = await runReplyTurn(deps, { ctx: CTX, text: "mera order kahan hai" });
    expect(r.reply).toEqual({
      text: FALLBACK_TEXT.en,
      source: "fixed",
      needsMerchant: true,
      reason: "handover:order_status_unavailable",
    });
    expect(log).toEqual(["intent_extraction"]);
  });
  it("hands over when the extraction fails, with the gateway status", async () => {
    const { deps } = setup({ extraction: { ok: false, status: "over_budget", reason: "x" } });
    const r = await runReplyTurn(deps, { ctx: CTX, text: "2 kilo sugar" });
    expect(r.intent).toBe("unclear");
    expect(r.extractionStatus).toBe("over_budget");
    expect(r.reply.reason).toBe("handover:extraction_failed");
  });
  it("hands over a platform scope or a missing shop id without any call", async () => {
    const { deps, log } = setup();
    const r = await runReplyTurn(deps, { ctx: { ...CTX, shopId: null }, text: "x" });
    expect(r.reply.reason).toBe("handover:no_shop");
    expect(log).toEqual([]);
  });
});

describe("runReplyTurn never throws", () => {
  it("turns a failing database read into the fixed text with a reason", async () => {
    const { deps } = setup({ resolution: "throw" });
    const r = await runReplyTurn(deps, { ctx: CTX, text: "2 kilo sugar" });
    expect(r).toEqual({
      intent: "unclear",
      extractionStatus: "error",
      mode: "fixed",
      reply: {
        text: FALLBACK_TEXT.en,
        source: "fixed",
        needsMerchant: true,
        reason: "pipeline_error",
      },
    });
  });
  it("turns a throwing gateway into a hand-over (the extraction never throws, it returns the safe result)", async () => {
    const { deps } = setup({ extraction: "throw" });
    const r = await runReplyTurn(deps, { ctx: CTX, text: "2 kilo sugar" });
    expect(r.reply.needsMerchant).toBe(true);
    expect(r.reply.source).toBe("fixed");
  });
});

describe("runReplyTurn: questions (phase 28B-3)", () => {
  const found = {
    kind: "found" as const,
    itemIndex: 0,
    itemText: "sugar",
    info: { name: "Sugar 1kg", unitCode: "kg", priceMinor: 15000, stock: "in_stock" as const },
  };
  const lookup = (entries: Lookup["entries"] = [found]): Lookup => ({
    currency: "PKR",
    entries,
    catalogTruncated: false,
  });
  function withLookup(o: Parameters<typeof setup>[0] & { lookup?: Lookup | "throw" } = {}) {
    const s = setup(o);
    s.deps.matching = {
      ...s.deps.matching,
      lookup: async (shopId, items) => {
        s.log.push(`lookup:${shopId}:${items.length}`);
        if (o.lookup === "throw") throw new Error("db");
        return o.lookup ?? lookup();
      },
    };
    return s;
  }
  const userOf = (calls: PromptCallInput<unknown>[]): string =>
    (calls[calls.length - 1] as PromptCallInput<unknown>).user;

  it("answers a greeting with one reply call and no lookup, no matching, no address check", async () => {
    const { deps, log } = setup({
      extraction: okOut(ex({ intent: "greeting", items: [] })),
      reply: okOut({ text: "Hello! How can we help?" }),
    });
    const r = await runReplyTurn(deps, { ctx: CTX, text: "salam" });
    expect(log).toEqual(["intent_extraction", "customer_reply"]);
    expect(r).toEqual({
      intent: "greeting",
      extractionStatus: null,
      mode: "greeting",
      reply: { text: "Hello! How can we help?", source: "ai", needsMerchant: false, reason: null },
    });
  });
  it("answers a price question from the lookup: the price of one unit, no quote, no matching.resolve", async () => {
    const { deps, log, calls } = withLookup({
      extraction: okOut(
        ex({
          intent: "price_question",
          items: [{ name_text: "sugar", quantity: null, unit: null }],
        }),
      ),
      reply: okOut({ text: "Sugar 1kg is 150.00 per kg." }),
    });
    const r = await runReplyTurn(deps, { ctx: CTX, text: "sugar ka rate?" });
    expect(log).toEqual(["intent_extraction", `lookup:${SHOP}:1`, "customer_reply"]);
    expect(r.mode).toBe("item_info");
    expect(r.reply).toEqual({
      text: "Sugar 1kg is 150.00 per kg.",
      source: "ai",
      needsMerchant: false,
      reason: null,
    });
    expect(userOf(calls)).toMatch(/"price":"150.00"/);
    expect(userOf(calls)).toMatch(/"stock":"in_stock"/);
  });
  it("answers product and stock questions the same way, with the focus in the facts", async () => {
    for (const [intent, focus] of [
      ["product_question", "product"],
      ["stock_question", "stock"],
    ] as const) {
      const { deps, calls } = withLookup({
        extraction: okOut(ex({ intent })),
        reply: okOut({ text: "Yes, Sugar 1kg is in stock at 150.00." }),
      });
      const r = await runReplyTurn(deps, { ctx: CTX, text: "sugar hai?" });
      expect(r.mode).toBe("item_info");
      expect(userOf(calls)).toMatch(new RegExp(`"focus":"${focus}"`));
    }
  });
  it("never gives the stock number to the model, and refuses a reply that brings a number the facts do not hold", async () => {
    const { deps, calls } = withLookup({
      extraction: okOut(ex({ intent: "stock_question" })),
      reply: okOut({ text: "We have 40 in stock." }),
    });
    const r = await runReplyTurn(deps, { ctx: CTX, text: "sugar hai?" });
    expect(userOf(calls)).not.toMatch(/available|40/);
    expect(r.reply).toEqual({
      text: FALLBACK_TEXT.en,
      source: "fixed",
      needsMerchant: true,
      reason: "unsafe_number",
    });
  });
  it("asks which item when a question names none (no lookup call)", async () => {
    const { deps, log, calls } = withLookup({
      extraction: okOut(ex({ intent: "price_question", items: [] })),
      lookup: lookup([]),
      reply: okOut({ text: "Which item do you mean?" }),
    });
    const r = await runReplyTurn(deps, { ctx: CTX, text: "price?" });
    expect(r.mode).toBe("clarify");
    expect(log).toContain(`lookup:${SHOP}:0`);
    expect(userOf(calls)).toMatch(/items_missing/);
  });
  it("hands an item question over when the pipeline has no lookup service", async () => {
    const { deps, log } = setup({ extraction: okOut(ex({ intent: "price_question" })) });
    const r = await runReplyTurn(deps, { ctx: CTX, text: "sugar ka rate?" });
    expect(r.reply.reason).toBe("handover:no_lookup");
    expect(log).toEqual(["intent_extraction"]);
  });
  it("answers a delivery question from the address check with the saved city, and asks for the city when none is known", async () => {
    const a = setup({
      extraction: okOut(ex({ intent: "delivery_question", items: [] })),
      reply: okOut({ text: "Yes, we deliver to Karachi." }),
    });
    const r = await runReplyTurn(a.deps, {
      ctx: CTX,
      text: "karachi deliver karte?",
      address: { city: "Karachi", line1: "House 5 Block C" },
    });
    expect(r.mode).toBe("shop_info");
    expect(a.log).toEqual([
      "intent_extraction",
      `check:${SHOP}:{"city":"Karachi","line1":"House 5 Block C"}`,
      "customer_reply",
    ]);
    expect(userOf(a.calls)).toMatch(/"delivery":"covered"/);
    expect(userOf(a.calls)).toMatch(/"city":"Karachi"/);
    const b = setup({
      extraction: okOut(ex({ intent: "delivery_question", items: [] })),
      context: ready({
        delivery: null,
        payments: [],
        ready: false,
        clarifications: [{ kind: "address_missing", fields: ["city", "line1"] }],
      }),
      reply: okOut({ text: "Which city are you in?" }),
    });
    await runReplyTurn(b.deps, { ctx: CTX, text: "deliver karte?" });
    expect(userOf(b.calls)).toMatch(/"delivery":"city_needed"/);
    expect(userOf(b.calls)).not.toMatch(/payments|city":/);
  });
  it("answers a payment question with the payment methods only when the city is covered", async () => {
    const { deps, calls } = setup({
      extraction: okOut(ex({ intent: "payment_question", items: [] })),
      reply: okOut({ text: "You can pay cash on delivery." }),
    });
    const r = await runReplyTurn(deps, {
      ctx: CTX,
      text: "payment kaise?",
      address: { city: "Lahore", line1: "Street 1 Gulberg" },
    });
    expect(r.mode).toBe("shop_info");
    expect(r.reply.source).toBe("ai");
    expect(userOf(calls)).toMatch(/"payments":\["cash_on_delivery"\]/);
  });
  it("hands a delivery or payment question over when the shop cannot deliver or cannot take payment, and when the shop is not found", async () => {
    const noDelivery = setup({
      extraction: okOut(ex({ intent: "delivery_question", items: [] })),
      context: ready({
        handover: true,
        ready: false,
        delivery: null,
        clarifications: [{ kind: "no_delivery_method" }],
      }),
    });
    expect((await runReplyTurn(noDelivery.deps, { ctx: CTX, text: "x" })).reply.reason).toBe(
      "handover:no_delivery_method",
    );
    const noPay = setup({
      extraction: okOut(ex({ intent: "payment_question", items: [] })),
      context: ready({
        handover: true,
        ready: false,
        clarifications: [{ kind: "no_payment_method", reason: "cod_not_allowed" }],
      }),
    });
    expect((await runReplyTurn(noPay.deps, { ctx: CTX, text: "x" })).reply.reason).toBe(
      "handover:no_payment_method",
    );
    const none = setup({
      extraction: okOut(ex({ intent: "payment_question", items: [] })),
      context: null,
    });
    expect((await runReplyTurn(none.deps, { ctx: CTX, text: "x" })).reply.reason).toBe(
      "handover:no_context",
    );
  });
  it("a failing lookup is the fixed text with pipeline_error, never a throw", async () => {
    const { deps } = withLookup({
      extraction: okOut(ex({ intent: "price_question" })),
      lookup: "throw",
    });
    const r = await runReplyTurn(deps, { ctx: CTX, text: "sugar ka rate?" });
    expect(r.reply.reason).toBe("pipeline_error");
  });
});
