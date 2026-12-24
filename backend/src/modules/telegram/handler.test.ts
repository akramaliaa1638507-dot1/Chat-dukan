import { pino } from "pino";
import { describe, expect, it, vi } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { PermanentJobError } from "../../jobs/errors.js";
import type { WebhookJobContext } from "../../jobs/registry.js";
import { InboundError } from "../conversations/inbound.js";
import type { InboundInput, InboundResult, InboundService } from "../conversations/inbound.js";
import { createTelegramHandler } from "./handler.js";

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ACCOUNT = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const EVENT = "e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1";
const message = (over: Record<string, unknown> = {}) => ({
  externalMessageId: "555:7",
  chatId: "555",
  contentType: "text",
  text: "salam",
  name: "Ali Khan",
  username: "ali_k",
  sentAt: "2025-12-17T19:33:20.000Z",
  ...over,
});
const payload = (over: Record<string, unknown> = {}) => ({
  update_id: "900",
  bot_id: "123456789",
  message: message(),
  ...over,
});

function setup(opts: { accounts?: { id: string }[]; fail?: unknown } = {}) {
  const calls: InboundInput[] = [];
  const queries: { sql: string; params: unknown[] }[] = [];
  const warn = vi.fn();
  const inbound: InboundService = {
    recordInbound: vi.fn((_s: string, input: InboundInput): Promise<InboundResult> => {
      if (opts.fail) return Promise.reject(opts.fail);
      calls.push(input);
      return Promise.resolve({
        status: "stored",
        customerId: "c",
        conversationId: "v",
        messageId: "m",
        newCustomer: true,
        newConversation: true,
        throttled: false,
        aiAllowed: false,
      });
    }),
  };
  const run = (p: unknown) => {
    const ctx = {
      shopId: SHOP,
      inTx: (fn: (q: Queryable) => Promise<unknown>) =>
        fn({
          query: (sql: string, params: unknown[]) => {
            queries.push({ sql, params });
            return Promise.resolve({ rows: opts.accounts ?? [{ id: ACCOUNT }] });
          },
        } as unknown as Queryable),
      outbox: { enqueue: () => Promise.reject(new Error("not used")) },
      signal: new AbortController().signal,
      logger: Object.assign(pino({ level: "silent" }), { warn }),
      event: { id: EVENT, providerKey: "telegram", eventType: "message", attempts: 1 },
      payload: p,
    } as unknown as WebhookJobContext;
    return createTelegramHandler({ inbound })(ctx);
  };
  return { run, calls, queries, inbound, warn };
}

describe("telegram handler", () => {
  it("stores the message through the inbound door for the shop of the event, with the chat id as the customer's id and no phone", async () => {
    const t = setup();
    await t.run(payload());
    expect(t.calls).toEqual([
      {
        channelKey: "telegram",
        externalId: "555",
        externalMessageId: "555:7",
        contentType: "text",
        text: "salam",
        handle: "Ali Khan",
        integrationAccountId: ACCOUNT,
        webhookEventId: EVENT,
      },
    ]);
    expect(t.calls[0]).not.toHaveProperty("phone");
    expect(t.queries[0]?.params).toEqual(["telegram", "123456789"]);
  });
  it("uses @username when there is no name, and no handle when there is neither", async () => {
    const a = setup();
    await a.run(payload({ message: message({ name: null }) }));
    expect(a.calls[0]?.handle).toBe("@ali_k");
    const b = setup();
    await b.run(payload({ message: message({ name: null, username: null }) }));
    expect(b.calls[0]).not.toHaveProperty("handle");
  });
  it("an ignored update, or a payload that was blanked, stores nothing and asks nothing", async () => {
    const t = setup();
    await t.run({ update_id: "5", ignored: "not_private" });
    await t.run({});
    await t.run(null);
    expect(t.inbound.recordInbound).not.toHaveBeenCalled();
    expect(t.queries).toHaveLength(0);
  });
  it("a bot that is not active for this shop (none, or two) stores nothing", async () => {
    for (const accounts of [[], [{ id: "x" }, { id: "y" }]]) {
      const t = setup({ accounts });
      await t.run(payload());
      expect(t.inbound.recordInbound).not.toHaveBeenCalled();
    }
  });
  it("a malformed message is a permanent failure, never stored", async () => {
    for (const p of [
      payload({ bot_id: undefined }),
      payload({ bot_id: "12" }),
      payload({ message: message({ chatId: "abc" }) }),
      payload({ message: message({ contentType: "sticker" }) }),
      payload({ message: message({ text: 5 }) }),
      payload({ message: message({ externalMessageId: "x".repeat(61) }) }),
    ]) {
      const t = setup();
      await expect(t.run(p)).rejects.toBeInstanceOf(PermanentJobError);
      expect(t.inbound.recordInbound).not.toHaveBeenCalled();
    }
  });
  it("a message the door refuses is skipped with a warning; any other error repeats the event", async () => {
    const a = setup({ fail: new InboundError("text_too_long", "x") });
    await a.run(payload());
    expect(a.warn).toHaveBeenCalledOnce();
    const b = setup({ fail: new Error("db down") });
    await expect(b.run(payload())).rejects.toThrow("db down");
  });
  it("the log never holds the message text", async () => {
    const a = setup({ fail: new InboundError("text_too_long", "x") });
    await a.run(payload());
    expect(JSON.stringify(a.warn.mock.calls)).not.toContain("salam");
  });
});
