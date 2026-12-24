import { describe, expect, it } from "vitest";
import { createCustomerTurnHandler, pickAddress, replyClientKey } from "./handler.js";
import type { CustomerTurnDeps, InboundRow } from "./handler.js";
import { PermanentJobError } from "../../../jobs/errors.js";
import { DuplicateMessageError } from "../../conversations/repo.js";
import { FALLBACK_TEXT } from "../reply/index.js";
import type { OutboxJobContext } from "../../../jobs/registry.js";
import type { OutboxEventInput } from "../../../jobs/outbox.js";
import type { GatewayOutcome, PromptCallInput } from "../gateway/index.js";
import type { Resolution } from "../matching/index.js";
import type { ContextCheck } from "../validation/index.js";

const SHOP = "22222222-2222-4222-8222-222222222222";
const CONV = "33333333-3333-4333-8333-333333333333";
const MSG = "44444444-4444-4444-8444-444444444444";
const AGENT = "11111111-1111-4111-8111-111111111111";
const NOTIFICATION = "70000000-0000-4000-8000-000000000001";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
const resolved: Resolution = {
  currency: "PKR",
  lines: [{ itemIndex: 0, itemText: "sugar", line }],
  clarifications: [],
  complete: true,
  subtotalMinor: 30000,
  catalogTruncated: false,
};
const address = {
  complete: true,
  missing: [],
  tooShort: [],
  tooLong: [],
} as ContextCheck["address"];
const ready: ContextCheck = {
  address,
  delivery: { covered: true, via: ["own_riders"], codPossible: true },
  payments: ["cash_on_delivery"],
  clarifications: [],
  handover: false,
  ready: true,
};
const okOut = (data: unknown): GatewayOutcome<unknown> => ({
  ok: true,
  data,
  usage: { input_tokens: 1, output_tokens: 1 },
  costMicro: 1,
  provider: "openai",
  model: "m",
  routeUsed: "primary",
});

interface Opts {
  inbound?: InboundRow | null;
  channel?: string;
  aiModes?: string[]; // value of ai_mode at each read of the conversation
  exists?: boolean;
  agent?: string | null;
  intent?: string;
  reply?: string;
  duplicate?: boolean;
  /** The notification key was already used (a repeated job): `insert` returns null. */
  notifyRepeat?: boolean;
  addresses?: {
    is_default: boolean;
    city: string;
    line1: string;
    line2: string | null;
    postal_code: string | null;
  }[];
}

function setup(o: Opts = {}) {
  const inserted: Record<string, unknown>[] = [];
  const patches: Record<string, unknown>[] = [];
  const enqueued: OutboxEventInput[] = [];
  const tasks: string[] = [];
  const checks: unknown[] = [];
  const notified: {
    shopId: string;
    kind: string;
    conversationId: string | null;
    dedupeKey: string;
  }[] = [];
  let gets = 0;
  const modes = o.aiModes ?? ["on", "on"];
  const deps: CustomerTurnDeps = {
    turn: {
      gateway: {
        callPrompt: async <T>(input: PromptCallInput<T>) => {
          tasks.push(input.task);
          if (input.task === "intent_extraction")
            return okOut({
              intent: o.intent ?? "order",
              confidence_milli: 900,
              language: "en",
              items: [{ name_text: "sugar", quantity: 2, unit: "kg" }],
              address_fragments: [],
              needs_clarification: false,
            }) as unknown as GatewayOutcome<T>;
          return okOut({
            text: o.reply ?? "Sugar 1kg x 2 = 300.00. Cash on delivery. Reply yes to confirm.",
          }) as unknown as GatewayOutcome<T>;
        },
      },
      matching: { resolve: async () => resolved },
      context: {
        check: async (_s, draft) => {
          checks.push(draft);
          return ready;
        },
      },
    },
    reads: {
      readInbound: async () =>
        o.inbound === undefined
          ? {
              id: MSG,
              conversation_id: CONV,
              direction: "in",
              sender_type: "customer",
              content_type: "text",
              text: "2 kilo sugar",
            }
          : o.inbound,
    },
    conversations: {
      get: async () =>
        ({
          id: CONV,
          customer_id: "c1",
          channel_key: o.channel ?? "whatsapp",
          ai_mode: modes[Math.min(gets++, modes.length - 1)],
        }) as never,
      lock: async () => true,
      update: async (_q, _s, _id, patch) => {
        patches.push(patch as Record<string, unknown>);
      },
      findMessageByClientKey: async () => (o.exists ? ({ id: "old" } as never) : null),
      insertMessage: async (_q, _s, m) => {
        if (o.duplicate) throw new DuplicateMessageError("client");
        inserted.push(m as unknown as Record<string, unknown>);
        return { id: "out1" } as never;
      },
    },
    customers: { addresses: async () => (o.addresses ?? []) as never },
    agents: { agentOf: async () => (o.agent === undefined ? AGENT : o.agent) },
    notifications: {
      insert: async (_q, shopId, n) => {
        notified.push({ shopId, ...n });
        return o.notifyRepeat ? null : NOTIFICATION;
      },
    },
  };
  const ctx = (
    payload: Record<string, unknown> = { messageId: MSG, conversationId: CONV },
  ): OutboxJobContext =>
    ({
      shopId: SHOP,
      inTx: async (fn: (q: never) => Promise<unknown>) => fn({} as never),
      outbox: {
        enqueue: async (_q: unknown, e: OutboxEventInput) => {
          enqueued.push(e);
          return { id: "e", inserted: true };
        },
      },
      signal: new AbortController().signal,
      logger: {} as never,
      event: {
        id: "e1",
        eventType: "ai.customer_turn",
        aggregateType: "message",
        aggregateId: MSG,
        threadKey: `conv:${CONV}`,
        payload,
        attempts: 1,
      },
    }) as unknown as OutboxJobContext;
  return {
    handler: createCustomerTurnHandler(deps),
    ctx,
    inserted,
    patches,
    enqueued,
    tasks,
    checks,
    notified,
  };
}

describe("createCustomerTurnHandler: a reply is stored and sent", () => {
  it("stores one AI reply (queued, with the key of the message) and writes the WhatsApp send event in the same transaction", async () => {
    const t = setup();
    await t.handler(t.ctx());
    expect(t.tasks).toEqual(["intent_extraction", "customer_reply"]);
    expect(t.inserted).toHaveLength(1);
    expect(t.inserted[0]).toEqual({
      conversationId: CONV,
      direction: "out",
      senderType: "ai",
      senderMembershipId: null,
      externalMessageId: null,
      clientKey: replyClientKey(MSG),
      contentType: "text",
      text: "Sugar 1kg x 2 = 300.00. Cash on delivery. Reply yes to confirm.",
      mediaId: null,
      languageCode: null,
      deliveryStatus: "queued",
      throttled: false,
    });
    expect(t.patches).toEqual([]);
    expect(t.enqueued).toEqual([
      {
        shopId: SHOP,
        eventType: "whatsapp.send",
        idempotencyKey: "whatsapp.send:out1",
        aggregateType: "message",
        aggregateId: "out1",
        threadKey: `conv:${CONV}`,
        payload: { messageId: "out1" },
      },
    ]);
  });
  it("writes no send event on a channel that does not need one (the web chat widget reads the stored message)", async () => {
    const t = setup({ channel: "web_chat" });
    await t.handler(t.ctx());
    expect(t.inserted).toHaveLength(1);
    expect(t.enqueued).toEqual([]);
  });
  it("hands the conversation to a person (ai_mode human) when the reply is a fixed text, and still sends that text", async () => {
    const t = setup({ intent: "confirmation" });
    await t.handler(t.ctx());
    expect(t.inserted[0]?.["text"]).toBe(FALLBACK_TEXT.en);
    expect(t.patches).toEqual([{ aiMode: "human" }]);
    expect(t.enqueued.map((e) => e.eventType)).toEqual(["notification.deliver", "whatsapp.send"]);
  });
  it("phase 28B-3: a greeting gets an AI reply and the AI stays on for the conversation (no hand-over)", async () => {
    const t = setup({ intent: "greeting", reply: "Hello! How can we help you today?" });
    await t.handler(t.ctx());
    expect(t.tasks).toEqual(["intent_extraction", "customer_reply"]);
    expect(t.inserted[0]?.["text"]).toBe("Hello! How can we help you today?");
    expect(t.patches).toEqual([]);
    expect(t.enqueued).toHaveLength(1);
  });
  it("hands over and sends the fixed text when the model's text is refused by our check", async () => {
    const t = setup({ reply: "Total Rs 999" });
    await t.handler(t.ctx());
    expect(t.inserted[0]?.["text"]).toBe(FALLBACK_TEXT.en);
    expect(t.patches).toEqual([{ aiMode: "human" }]);
  });
  it("uses the default saved address of the customer as the start of the address check", async () => {
    const t = setup({
      addresses: [
        {
          is_default: false,
          city: "Lahore",
          line1: "Street 1 Gulberg",
          line2: null,
          postal_code: null,
        },
        {
          is_default: true,
          city: "Karachi",
          line1: "House 5 Block C",
          line2: null,
          postal_code: "75500",
        },
      ],
    });
    await t.handler(t.ctx());
    expect(t.checks).toEqual([
      { city: "Karachi", line1: "House 5 Block C", line2: null, postal_code: "75500" },
    ]);
  });
  it("sends the fixed text and hands over when the shop has no agent row, without any AI call", async () => {
    const t = setup({ agent: null });
    await t.handler(t.ctx());
    expect(t.tasks).toEqual([]);
    expect(t.inserted[0]?.["text"]).toBe(FALLBACK_TEXT.en);
    expect(t.patches).toEqual([{ aiMode: "human" }]);
  });
});

describe("createCustomerTurnHandler: nothing to do", () => {
  const none = async (o: Opts) => {
    const t = setup(o);
    await t.handler(t.ctx());
    expect(t.tasks).toEqual([]);
    expect(t.inserted).toEqual([]);
    expect(t.enqueued).toEqual([]);
    expect(t.patches).toEqual([]);
  };
  it("ends without a call when the message is gone, is not an inbound customer message or has no text", async () => {
    await none({ inbound: null });
    await none({
      inbound: {
        id: MSG,
        conversation_id: CONV,
        direction: "out",
        sender_type: "ai",
        content_type: "text",
        text: "x",
      },
    });
    await none({
      inbound: {
        id: MSG,
        conversation_id: "55555555-5555-4555-8555-555555555555",
        direction: "in",
        sender_type: "customer",
        content_type: "text",
        text: "x",
      },
    });
    await none({
      inbound: {
        id: MSG,
        conversation_id: CONV,
        direction: "in",
        sender_type: "customer",
        content_type: "image",
        text: null,
      },
    });
    await none({
      inbound: {
        id: MSG,
        conversation_id: CONV,
        direction: "in",
        sender_type: "customer",
        content_type: "text",
        text: "   ",
      },
    });
  });
  it("ends without a call when the AI is no longer on for the conversation", async () => {
    await none({ aiModes: ["human"] });
    await none({ aiModes: ["paused"] });
  });
  it("ends without a call when this message already has a reply (a repeated job)", async () => {
    await none({ exists: true });
  });
  it("drops the reply when a person took over while the pipeline ran", async () => {
    const t = setup({ aiModes: ["on", "human"] });
    await t.handler(t.ctx());
    expect(t.tasks).toEqual(["intent_extraction", "customer_reply"]);
    expect(t.inserted).toEqual([]);
    expect(t.enqueued).toEqual([]);
    expect(t.patches).toEqual([]);
  });
  it("treats a second reply with the same key (a race) as done: nothing more is written and nothing throws", async () => {
    const t = setup({ duplicate: true });
    await t.handler(t.ctx());
    expect(t.patches).toEqual([]);
    expect(t.enqueued).toEqual([]);
  });
});

describe("createCustomerTurnHandler: bad events", () => {
  it("refuses an event without valid ids for good (no retry)", async () => {
    const t = setup();
    let err: unknown;
    try {
      await t.handler(t.ctx({ messageId: "nope", conversationId: CONV }));
    } catch (e) {
      err = e;
    }
    expect(err instanceof PermanentJobError).toBe(true);
  });
});

describe("replyClientKey and pickAddress", () => {
  it("makes a stable uuid per message", () => {
    expect(replyClientKey(MSG)).toMatch(UUID);
    expect(replyClientKey(MSG)).toBe(replyClientKey(MSG));
    expect(replyClientKey(MSG)).not.toBe(replyClientKey("55555555-5555-4555-8555-555555555555"));
  });
  it("prefers the default address, else the first, else nothing", () => {
    const a = { is_default: false, city: "A", line1: "line a a", line2: null, postal_code: null };
    const b = { is_default: true, city: "B", line1: "line b b", line2: "x", postal_code: "1" };
    expect(pickAddress([a, b])).toEqual({
      city: "B",
      line1: "line b b",
      line2: "x",
      postal_code: "1",
    });
    expect(pickAddress([a])).toEqual({
      city: "A",
      line1: "line a a",
      line2: null,
      postal_code: null,
    });
    expect(pickAddress([])).toBeUndefined();
  });
});

describe("createCustomerTurnHandler: the hand-over notification (phase 28B-3b)", () => {
  const deliver = {
    shopId: SHOP,
    eventType: "notification.deliver",
    idempotencyKey: `notify.deliver:${NOTIFICATION}`,
    aggregateType: "notification",
    aggregateId: NOTIFICATION,
    payload: { notificationId: NOTIFICATION },
  };
  it("a hand-over writes ONE handover notification (key per customer message, ids only) and the event that sends it outside the app", async () => {
    const t = setup({ intent: "confirmation" });
    await t.handler(t.ctx());
    expect(t.notified).toEqual([
      { shopId: SHOP, kind: "handover", conversationId: CONV, dedupeKey: `handover:${MSG}` },
    ]);
    expect(t.enqueued).toContainEqual(deliver);
    expect(JSON.stringify(t.notified)).not.toMatch(/kilo|sugar/);
  });
  it("also for a hand-over because the reply was refused, and because the shop has no agent row", async () => {
    const refused = setup({ reply: "Total Rs 999" });
    await refused.handler(refused.ctx());
    expect(refused.notified).toHaveLength(1);
    const noAgent = setup({ agent: null });
    await noAgent.handler(noAgent.ctx());
    expect(noAgent.notified).toHaveLength(1);
    expect(noAgent.patches).toEqual([{ aiMode: "human" }]);
  });
  it("also on a channel with no send event (the web chat widget): the person still hears about it", async () => {
    const t = setup({ intent: "confirmation", channel: "web_chat" });
    await t.handler(t.ctx());
    expect(t.enqueued).toEqual([deliver]);
  });
  it("an answered message (an order summary, a greeting) writes no notification", async () => {
    for (const intent of ["order", "greeting"]) {
      const t = setup({
        intent,
        reply: intent === "greeting" ? "Hello! How can we help?" : undefined,
      });
      await t.handler(t.ctx());
      expect(t.notified).toEqual([]);
      expect(t.enqueued.map((e) => e.eventType)).toEqual(["whatsapp.send"]);
    }
  });
  it("a repeated job (the key is already used) writes no second delivery event", async () => {
    const t = setup({ intent: "confirmation", notifyRepeat: true });
    await t.handler(t.ctx());
    expect(t.notified).toHaveLength(1);
    expect(t.enqueued.map((e) => e.eventType)).toEqual(["whatsapp.send"]);
  });
  it("writes nothing when a person took over meanwhile (the reply is dropped), and nothing when the reply already exists", async () => {
    const meanwhile = setup({ intent: "confirmation", aiModes: ["on", "human"] });
    await meanwhile.handler(meanwhile.ctx());
    expect(meanwhile.notified).toEqual([]);
    const exists = setup({ intent: "confirmation", exists: true });
    await exists.handler(exists.ctx());
    expect(exists.notified).toEqual([]);
  });
});

describe("createCustomerTurnHandler: voice notes (phase 31B)", () => {
  const audio = (o: Partial<InboundRow> = {}): InboundRow => ({
    id: MSG,
    conversation_id: CONV,
    direction: "in",
    sender_type: "customer",
    content_type: "audio",
    text: "[audio]",
    transcript: "2 kilo sugar",
    ...o,
  });

  it("answers from the transcript, never from the marker text", async () => {
    const t = setup({ inbound: audio() });
    await t.handler(t.ctx());
    expect(t.tasks).toEqual(["intent_extraction", "customer_reply"]);
    expect(t.inserted).toHaveLength(1);
  });

  it("does nothing while the voice note has no transcript (the first event, written when the message was stored)", async () => {
    for (const transcript of [null, undefined, "   "]) {
      const t = setup({ inbound: audio({ transcript }) });
      await t.handler(t.ctx());
      expect(t.tasks).toEqual([]);
      expect(t.inserted).toEqual([]);
    }
  });

  it("a note that could not be read gets the fixed text and a hand-over, without a model call", async () => {
    const t = setup({ inbound: audio({ transcript: null }) });
    await t.handler(t.ctx({ messageId: MSG, conversationId: CONV, unreadable: true }));
    expect(t.tasks).toEqual([]);
    expect(t.inserted).toHaveLength(1);
    expect(t.inserted[0]?.["text"]).toBe(FALLBACK_TEXT.en);
    expect(t.patches).toEqual([{ aiMode: "human" }]);
    expect(t.notified).toHaveLength(1);
    expect(t.enqueued.map((e) => e.eventType)).toContain("whatsapp.send");
  });

  it("a transcript over 1500 characters is a person's work: the fixed text and a hand-over, without a model call", async () => {
    const t = setup({ inbound: audio({ transcript: "a".repeat(1501) }) });
    await t.handler(t.ctx());
    expect(t.tasks).toEqual([]);
    expect(t.inserted[0]?.["text"]).toBe(FALLBACK_TEXT.en);
    expect(t.patches).toEqual([{ aiMode: "human" }]);
    const ok = setup({ inbound: audio({ transcript: "a".repeat(1500) }) });
    await ok.handler(ok.ctx());
    expect(ok.tasks).toEqual(["intent_extraction", "customer_reply"]);
  });

  it("the unreadable flag means nothing for a text message", async () => {
    const t = setup();
    await t.handler(t.ctx({ messageId: MSG, conversationId: CONV, unreadable: true }));
    expect(t.tasks).toEqual(["intent_extraction", "customer_reply"]);
  });
});

describe("createCustomerTurnHandler: pictures (phase 32B)", () => {
  const photo = (o: Partial<InboundRow> = {}): InboundRow => ({
    id: MSG,
    conversation_id: CONV,
    direction: "in",
    sender_type: "customer",
    content_type: "image",
    text: "[image] ye kitne ka hai",
    analysis: {
      kind: "product_photo",
      confidence_milli: 900,
      legible: true,
      summary: "A red shirt",
      needs_merchant: false,
      payment: {},
      amount_minor: null,
    },
    ...o,
  });
  const shot = (): InboundRow =>
    photo({
      analysis: {
        kind: "payment_screenshot",
        confidence_milli: 950,
        legible: true,
        summary: "Receipt",
        needs_merchant: true,
      },
    });

  it("does nothing while the picture has no analysis (the first event, written when the message was stored)", async () => {
    for (const analysis of [null, undefined]) {
      const t = setup({ inbound: photo({ analysis }) });
      await t.handler(t.ctx());
      expect(t.tasks).toEqual([]);
      expect(t.inserted).toEqual([]);
    }
  });

  it("a clear product photo is answered by the normal turn", async () => {
    const t = setup({ inbound: photo() });
    await t.handler(t.ctx());
    expect(t.tasks).toEqual(["intent_extraction", "customer_reply"]);
    expect(t.inserted).toHaveLength(1);
  });

  it("a payment screenshot gets the fixed text and a hand-over to the shop, without a model call", async () => {
    const t = setup({ inbound: shot() });
    await t.handler(t.ctx());
    expect(t.tasks).toEqual([]);
    expect(t.inserted).toHaveLength(1);
    expect(t.inserted[0]?.["text"]).toBe(FALLBACK_TEXT.en);
    expect(t.patches).toEqual([{ aiMode: "human" }]);
    expect(t.notified).toHaveLength(1);
    expect(t.enqueued.map((e) => e.eventType)).toContain("whatsapp.send");
  });

  it("a doubtful picture, a stored analysis that cannot be read back, and the unreadable flag all go to the shop without a model call", async () => {
    const doubtful = setup({
      inbound: photo({
        analysis: {
          kind: "product_photo",
          confidence_milli: 300,
          legible: true,
          summary: "?",
          needs_merchant: true,
        },
      }),
    });
    await doubtful.handler(doubtful.ctx());
    const broken = setup({ inbound: photo({ analysis: { kind: "weird" } }) });
    await broken.handler(broken.ctx());
    const unread = setup({ inbound: photo({ analysis: null }) });
    await unread.handler(unread.ctx({ messageId: MSG, conversationId: CONV, unreadable: true }));
    for (const t of [doubtful, broken, unread]) {
      expect(t.tasks).toEqual([]);
      expect(t.inserted[0]?.["text"]).toBe(FALLBACK_TEXT.en);
      expect(t.patches).toEqual([{ aiMode: "human" }]);
    }
  });

  it("a clear photo with no summary and no caption is a person's work", async () => {
    const t = setup({
      inbound: photo({
        text: "[image]",
        analysis: {
          kind: "other",
          confidence_milli: 900,
          legible: true,
          summary: "",
          needs_merchant: false,
        },
      }),
    });
    await t.handler(t.ctx());
    expect(t.tasks).toEqual([]);
    expect(t.patches).toEqual([{ aiMode: "human" }]);
  });
});
