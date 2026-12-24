import { describe, expect, it } from "vitest";
import {
  aiTurnOnStoredMessage,
  composeAfterStore,
  customerTurnEvent,
  imageTurnEvent,
  voiceTurnEvent,
} from "./hook.js";
import { CUSTOMER_TURN_EVENT } from "./events.js";
import type { Queryable } from "../../../db/pool.js";
import type { OutboxEventInput } from "../../../jobs/outbox.js";

const SHOP = "22222222-2222-4222-8222-222222222222";
const CONV = "33333333-3333-4333-8333-333333333333";
const MSG = "44444444-4444-4444-8444-444444444444";
const ev = (over: Record<string, unknown> = {}) => ({
  shopId: SHOP,
  customerId: "c",
  conversationId: CONV,
  messageId: MSG,
  throttled: false,
  aiAllowed: true,
  ...over,
});

describe("customerTurnEvent", () => {
  it("carries ids only, one key per message and the thread key of the conversation", () => {
    expect(customerTurnEvent(SHOP, CONV, MSG)).toEqual({
      shopId: SHOP,
      eventType: "ai.customer_turn",
      idempotencyKey: `ai.customer_turn:${MSG}`,
      aggregateType: "message",
      aggregateId: MSG,
      threadKey: `conv:${CONV}`,
      payload: { messageId: MSG, conversationId: CONV },
    });
    expect(CUSTOMER_TURN_EVENT).toBe("ai.customer_turn");
  });
});

describe("aiTurnOnStoredMessage", () => {
  it("writes the event in the transaction it is given, only when the AI may answer", async () => {
    const calls: { q: unknown; e: OutboxEventInput }[] = [];
    const q = {} as Queryable;
    const hook = aiTurnOnStoredMessage({
      enqueue: async (qq, e) => {
        calls.push({ q: qq, e });
      },
    });
    await hook(q, ev());
    expect(calls).toHaveLength(1);
    expect(calls[0]?.q).toBe(q);
    expect(calls[0]?.e.eventType).toBe("ai.customer_turn");
    await hook(q, ev({ aiAllowed: false }));
    await hook(q, ev({ throttled: true, aiAllowed: false }));
    expect(calls).toHaveLength(1);
  });
});

describe("composeAfterStore", () => {
  it("runs the hooks in order in the same transaction and stops at the first failure", async () => {
    const log: string[] = [];
    const q = {} as Queryable;
    await composeAfterStore(
      async () => {
        log.push("a");
      },
      async () => {
        log.push("b");
      },
    )(q, ev());
    expect(log).toEqual(["a", "b"]);
    const log2: string[] = [];
    let failed = false;
    try {
      await composeAfterStore(
        async () => {
          log2.push("a");
          throw new Error("x");
        },
        async () => {
          log2.push("b");
        },
      )(q, ev());
    } catch {
      failed = true;
    }
    expect(failed).toBe(true);
    expect(log2).toEqual(["a"]);
  });
});

describe("voiceTurnEvent (phase 31B)", () => {
  it("has its own key, so the key of the first event never blocks it, and carries ids and one flag only", () => {
    const first = customerTurnEvent(SHOP, CONV, MSG);
    const voice = voiceTurnEvent(SHOP, CONV, MSG, false);
    expect(voice.eventType).toBe(CUSTOMER_TURN_EVENT);
    expect(voice.idempotencyKey).not.toBe(first.idempotencyKey);
    expect(voice.idempotencyKey).toBe(`${CUSTOMER_TURN_EVENT}.voice:${MSG}`);
    expect(voice.threadKey).toBe(first.threadKey);
    expect(voice.payload).toEqual({ messageId: MSG, conversationId: CONV, unreadable: false });
    expect(voiceTurnEvent(SHOP, CONV, MSG, true).payload).toEqual({
      messageId: MSG,
      conversationId: CONV,
      unreadable: true,
    });
  });
});

describe("imageTurnEvent (phase 32B)", () => {
  it("has its own key, apart from the first event and the voice event, and carries ids and one flag only", () => {
    const keys = new Set([
      customerTurnEvent(SHOP, CONV, MSG).idempotencyKey,
      voiceTurnEvent(SHOP, CONV, MSG, false).idempotencyKey,
      imageTurnEvent(SHOP, CONV, MSG, false).idempotencyKey,
    ]);
    expect(keys.size).toBe(3);
    const e = imageTurnEvent(SHOP, CONV, MSG, true);
    expect(e.eventType).toBe(CUSTOMER_TURN_EVENT);
    expect(e.idempotencyKey).toBe(`${CUSTOMER_TURN_EVENT}.image:${MSG}`);
    expect(e.threadKey).toBe(`conv:${CONV}`);
    expect(e.payload).toEqual({ messageId: MSG, conversationId: CONV, unreadable: true });
  });
});
