import { pino } from "pino";
import { describe, expect, it, vi } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { PermanentJobError } from "../../jobs/errors.js";
import type { WebhookJobContext } from "../../jobs/registry.js";
import { InboundError } from "../conversations/inbound.js";
import type { InboundInput, InboundResult, InboundService } from "../conversations/inbound.js";
import { PHONE_ID, SENDER, textMsg, waBody } from "./fixtures.js";
import { createWhatsAppHandler } from "./handler.js";

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ACCOUNT = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const EVENT = "e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1";

function setup(opts: { accounts?: { id: string }[]; fail?: (i: InboundInput) => unknown } = {}) {
  const calls: InboundInput[] = [];
  const applied: { shopId: string; externalId: string; status: string; reason: string | null }[] =
    [];
  const queries: { sql: string; params: unknown[] }[] = [];
  const inbound: InboundService = {
    recordInbound: vi.fn((_shop: string, input: InboundInput): Promise<InboundResult> => {
      const err = opts.fail?.(input);
      if (err) return Promise.reject(err);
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
  const statuses = {
    applyStatus: (
      _q: Queryable,
      shopId: string,
      externalId: string,
      status: string,
      reason: string | null,
    ) => {
      applied.push({ shopId, externalId, status, reason });
      return Promise.resolve(true);
    },
  };
  const run = (payload: unknown) => {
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
      logger: pino({ level: "silent" }),
      event: { id: EVENT, providerKey: "whatsapp", eventType: "messages", attempts: 1 },
      payload,
    } as unknown as WebhookJobContext;
    return createWhatsAppHandler({ inbound, statuses })(ctx);
  };
  return { run, calls, queries, inbound, applied };
}

describe("whatsapp handler", () => {
  it("stores each message through the inbound door, for the shop of the event", async () => {
    const t = setup();
    await t.run(waBody([textMsg("wamid.1", "salam"), textMsg("wamid.2", "price?")]));
    expect(t.inbound.recordInbound).toHaveBeenCalledTimes(2);
    expect(t.calls[0]).toEqual({
      channelKey: "whatsapp",
      externalId: SENDER,
      externalMessageId: "wamid.1",
      contentType: "text",
      text: "salam",
      handle: "Ayesha",
      phone: `+${SENDER}`,
      integrationAccountId: ACCOUNT,
      webhookEventId: EVENT,
    });
    expect(vi.mocked(t.inbound.recordInbound).mock.calls[0]?.[0]).toBe(SHOP);
  });

  it("looks the number up by provider and phone number id, and only for an active account", async () => {
    const t = setup();
    await t.run(waBody([textMsg("wamid.1", "hi")]));
    expect(t.queries).toHaveLength(1);
    expect(t.queries[0]?.params).toEqual(["whatsapp", PHONE_ID]);
    expect(t.queries[0]?.sql).toContain("status not in ('disabled', 'revoked')");
  });

  it("does not link the event when two different people wrote in it", async () => {
    const t = setup();
    await t.run(waBody([textMsg("wamid.1", "a"), textMsg("wamid.2", "b", "923009999999")]));
    expect(t.calls).toHaveLength(2);
    for (const c of t.calls) expect(c).not.toHaveProperty("webhookEventId");
  });

  it("stores nothing when the number is not an active account of this shop", async () => {
    const t = setup({ accounts: [] });
    await t.run(waBody([textMsg("wamid.1", "hi")]));
    expect(t.inbound.recordInbound).not.toHaveBeenCalled();
  });

  it("a body without messages or statuses does nothing, and a status-only body does not even look up the account", async () => {
    const t = setup();
    await t.run({});
    await t.run(waBody([], { statuses: [{ id: "wamid.1", status: "read" }] }));
    expect(t.inbound.recordInbound).not.toHaveBeenCalled();
    expect(t.queries).toHaveLength(0);
  });

  it("applies every status report of the event to the shop of the event", async () => {
    const t = setup();
    await t.run(
      waBody([], {
        statuses: [
          { id: "wamid.1", status: "delivered" },
          { id: "wamid.2", status: "failed", errors: [{ code: 131047 }] },
        ],
      }),
    );
    expect(t.applied).toEqual([
      { shopId: SHOP, externalId: "wamid.1", status: "delivered", reason: null },
      { shopId: SHOP, externalId: "wamid.2", status: "failed", reason: "meta_131047" },
    ]);
  });

  it("a body with both messages and statuses stores the messages and applies the statuses", async () => {
    const t = setup();
    await t.run(
      waBody([textMsg("wamid.1", "hi")], { statuses: [{ id: "wamid.9", status: "read" }] }),
    );
    expect(t.calls).toHaveLength(1);
    expect(t.applied).toHaveLength(1);
  });

  it("a body with messages but not exactly one number is a permanent failure", async () => {
    const t = setup();
    const two = {
      object: "whatsapp_business_account",
      entry: [
        waBody([textMsg("a", "x")], { phoneId: "111" })["entry"],
        waBody([textMsg("b", "x")], { phoneId: "222" })["entry"],
      ].flat(),
    };
    await expect(t.run(two)).rejects.toBeInstanceOf(PermanentJobError);
  });

  it("a message the door refuses is skipped and the others are still stored", async () => {
    const t = setup({
      fail: (i) =>
        i.externalMessageId === "wamid.1" ? new InboundError("invalid_inbound", "text") : null,
    });
    await t.run(waBody([textMsg("wamid.1", "bad"), textMsg("wamid.2", "good")]));
    expect(t.calls.map((c) => c.externalMessageId)).toEqual(["wamid.2"]);
  });

  it("any other error is thrown, so the event is tried again", async () => {
    const t = setup({ fail: () => new Error("database down") });
    await expect(t.run(waBody([textMsg("wamid.1", "hi")]))).rejects.toThrow("database down");
  });

  it("leaves out the phone when the sender id is not a usable number", async () => {
    const t = setup();
    await t.run(waBody([textMsg("wamid.1", "hi", "12345")]));
    expect(t.calls[0]).not.toHaveProperty("phone");
  });
});
