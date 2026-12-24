import { describe, expect, it } from "vitest";
import type { Queryable } from "../../../db/pool.js";
import type { OutboxJobContext } from "../../../jobs/registry.js";
import { DuplicateMessageError } from "../../conversations/repo.js";
import { replyClientKey } from "../pipeline/handler.js";
import type { InboundRow } from "../pipeline/handler.js";
import { fixedText } from "../reply/index.js";
import { createCustomerFinisher } from "./customer-finish.js";
import type { RunRow } from "./run-store.js";
import type { RunResult } from "./types.js";

// Phase 33A-3c-1: what happens when a customer chat run ends.
const SHOP = "11111111-1111-4111-8111-111111111111";
const AGENT = "22222222-2222-4222-8222-222222222222";
const RUN = "33333333-3333-4333-8333-333333333333";
const CONV = "44444444-4444-4444-8444-444444444444";
const MSG = "55555555-5555-4555-8555-555555555555";
const STORED = "77777777-7777-4777-8777-777777777777";
const run = (over: Partial<RunRow> = {}): RunRow => ({
  id: RUN,
  agentId: AGENT,
  shopId: SHOP,
  agentKind: "customer_chat",
  agentStatus: "active",
  principalUserId: null,
  status: "running",
  triggerType: "customer_message",
  triggerRef: MSG,
  threadKey: `conversation:${CONV}`,
  counters: {
    steps: 1,
    toolCalls: 0,
    toolAttempts: 0,
    inputTokens: 0,
    outputTokens: 0,
    costMicros: 0,
  },
  attempts: 1,
  ...over,
});
const C = {
  steps: 1,
  toolCalls: 0,
  toolAttempts: 0,
  inputTokens: 0,
  outputTokens: 0,
  costMicros: 0,
};
const ok = (final = "Sugar costs 150."): RunResult => ({
  ...C,
  status: "succeeded",
  endReason: "completed",
  final,
  needsHuman: false,
});
const stopped = (): RunResult => ({
  ...C,
  status: "stopped",
  endReason: "max_steps",
  final: null,
  needsHuman: true,
});

function setup(
  o: {
    aiMode?: string;
    channel?: string;
    lock?: boolean;
    existing?: boolean;
    text?: string | null;
    dup?: boolean;
  } = {},
) {
  const log: string[] = [];
  const inserted: Record<string, unknown>[] = [];
  const updates: Record<string, unknown>[] = [];
  const notes: Record<string, unknown>[] = [];
  const events: Record<string, unknown>[] = [];
  const inbound: InboundRow | null =
    o.text === null
      ? null
      : {
          id: MSG,
          conversation_id: CONV,
          direction: "in",
          sender_type: "customer",
          content_type: "text",
          text: o.text ?? "price of sugar?",
        };
  const finish = createCustomerFinisher({
    reads: { readInbound: async () => inbound },
    conversations: {
      lock: async () => {
        log.push("lock");
        return o.lock !== false;
      },
      get: async () =>
        ({ ai_mode: o.aiMode ?? "on", channel_key: o.channel ?? "whatsapp" }) as never,
      findMessageByClientKey: async () => (o.existing ? ({ id: "x" } as never) : null),
      insertMessage: async (_q, _s, m) => {
        if (o.dup) throw new DuplicateMessageError("client");
        inserted.push(m as never);
        return { id: STORED } as never;
      },
      update: async (_q, _s, _id, p) => {
        updates.push(p as never);
      },
    },
    notifications: {
      insert: async (_q, _s, n) => {
        notes.push(n as never);
        return "note-1";
      },
    },
  });
  const ctx = {
    outbox: {
      enqueue: async (_q: Queryable, e: Record<string, unknown>) => {
        events.push(e);
        return { id: "e", created: true };
      },
    },
  } as unknown as OutboxJobContext;
  return {
    go: (r: RunRow, res: RunResult) => finish({} as Queryable, r, res, ctx),
    log,
    inserted,
    updates,
    notes,
    events,
  };
}

describe("customer chat finisher", () => {
  it("stores a checked final text as an ai message under the reply key and sends it on WhatsApp", async () => {
    const t = setup();
    await t.go(run(), ok());
    expect(t.inserted).toHaveLength(1);
    expect(t.inserted[0]).toMatchObject({
      conversationId: CONV,
      direction: "out",
      senderType: "ai",
      clientKey: replyClientKey(MSG),
      text: "Sugar costs 150.",
      deliveryStatus: "queued",
    });
    expect(t.updates).toHaveLength(0);
    expect(t.notes).toHaveLength(0);
    expect(t.events).toHaveLength(1);
    expect(t.events[0]).toMatchObject({
      eventType: "whatsapp.send",
      idempotencyKey: `whatsapp.send:${STORED}`,
      payload: { messageId: STORED },
    });
  });
  it("any other end stores the fixed text, hands the chat to a person and writes the hand-over notification", async () => {
    const t = setup();
    await t.go(run(), stopped());
    expect(t.inserted[0]).toMatchObject({ text: fixedText("en"), senderType: "ai" });
    expect(t.updates).toEqual([{ aiMode: "human" }]);
    expect(t.notes).toEqual([
      { kind: "handover", conversationId: CONV, dedupeKey: `handover:${MSG}` },
    ]);
    expect(t.events.map((e) => e["eventType"])).toContain("whatsapp.send");
  });
  it("a succeeded run with an empty text is treated as no answer", async () => {
    const t = setup();
    await t.go(run(), ok("   "));
    expect(t.inserted[0]).toMatchObject({ text: fixedText("en") });
    expect(t.updates).toEqual([{ aiMode: "human" }]);
  });
  it("the fixed text is in Urdu script when the customer wrote in it", async () => {
    const t = setup({ text: "چینی کی قیمت کیا ہے؟" });
    await t.go(run(), stopped());
    expect(t.inserted[0]).toMatchObject({ text: fixedText("ur_script") });
  });
  it("a chat that is not on WhatsApp gets no send event", async () => {
    const t = setup({ channel: "web_chat" });
    await t.go(run(), ok());
    expect(t.inserted).toHaveLength(1);
    expect(t.events).toHaveLength(0);
  });
  it("does nothing when a person took over, the conversation is gone, the message has a reply, or a repeated job meets the key", async () => {
    for (const o of [{ aiMode: "human" }, { lock: false }, { existing: true }, { dup: true }]) {
      const t = setup(o);
      await t.go(run(), ok());
      expect(t.inserted).toHaveLength(0);
      expect(t.events).toHaveLength(0);
      expect(t.notes).toHaveLength(0);
    }
  });
  it("does nothing for a run that is not a customer chat run of a message", async () => {
    for (const r of [
      run({ agentKind: "merchant_assistant" }),
      run({ triggerType: "manual" }),
      run({ triggerRef: null }),
      run({ threadKey: "abc" }),
    ]) {
      const t = setup();
      await t.go(r, ok());
      expect(t.log).toHaveLength(0);
      expect(t.inserted).toHaveLength(0);
    }
  });
});
