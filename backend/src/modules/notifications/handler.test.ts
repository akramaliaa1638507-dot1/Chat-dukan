import pino from "pino";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { PermanentJobError } from "../../jobs/errors.js";
import type { OutboxHandler } from "../../jobs/registry.js";
import { FakeNotifications } from "../../test-support/fake-notifications.js";
import { FakePrivacyEnv } from "../../test-support/fake-privacy.js";
import { NOTIFY_MESSAGE_EVENT } from "./events.js";
import {
  createNotifyMessageHandler,
  messageReceivedEvent,
  notifyOnStoredMessage,
  writeHandoverNotification,
} from "./handler.js";

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONV = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const MSG = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

let repo: FakeNotifications;

const enqueued: { eventType: string; idempotencyKey: string; payload?: Record<string, unknown> }[] =
  [];

const run = (payload: Record<string, unknown>) => {
  const handler: OutboxHandler = createNotifyMessageHandler({ repo });
  const ctx = {
    shopId: SHOP,
    inTx: (fn: (q: Queryable) => Promise<unknown>) => fn({} as Queryable),
    outbox: {
      enqueue: (
        _q: Queryable,
        e: { eventType: string; idempotencyKey: string; payload?: Record<string, unknown> },
      ) => Promise.resolve(void enqueued.push(e)),
    },
    signal: new AbortController().signal,
    logger: pino({ level: "silent" }),
    event: { id: "e1", eventType: NOTIFY_MESSAGE_EVENT, payload, attempts: 1 },
  } as unknown as Parameters<OutboxHandler>[0];
  return handler(ctx);
};

beforeEach(() => {
  repo = new FakeNotifications(new FakePrivacyEnv());
  enqueued.length = 0;
});

describe("messageReceivedEvent", () => {
  it("carries ids only and a key per message", () => {
    const e = messageReceivedEvent(SHOP, CONV, MSG);
    expect(e.eventType).toBe("notification.message_received");
    expect(e.idempotencyKey).toBe(`notify.message:${MSG}`);
    expect(e.payload).toEqual({ messageId: MSG, conversationId: CONV });
  });
});

describe("notifyOnStoredMessage", () => {
  it("writes the event for a stored message", async () => {
    const enqueue = vi.fn(() => Promise.resolve({}));
    await notifyOnStoredMessage({ enqueue })({} as Queryable, {
      shopId: SHOP,
      conversationId: CONV,
      messageId: MSG,
      throttled: false,
    });
    expect(enqueue).toHaveBeenCalledTimes(1);
  });
  it("writes nothing for a throttled sender", async () => {
    const enqueue = vi.fn(() => Promise.resolve({}));
    await notifyOnStoredMessage({ enqueue })({} as Queryable, {
      shopId: SHOP,
      conversationId: CONV,
      messageId: MSG,
      throttled: true,
    });
    expect(enqueue).not.toHaveBeenCalled();
  });
});

describe("the worker handler", () => {
  it("writes one notification, and a repeated job writes no second one", async () => {
    await run({ messageId: MSG, conversationId: CONV });
    await run({ messageId: MSG, conversationId: CONV });
    expect(repo.rows).toHaveLength(1);
    expect(repo.rows[0]).toMatchObject({
      kind: "message_received",
      conversation_id: CONV,
      dedupe_key: `message:${MSG}`,
    });
  });

  it("writes the delivery event once, with the notification id only", async () => {
    await run({ messageId: MSG, conversationId: CONV });
    await run({ messageId: MSG, conversationId: CONV });
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]?.eventType).toBe("notification.deliver");
    expect(enqueued[0]?.payload).toEqual({ notificationId: repo.rows[0]?.id });
  });

  it("fails for good when the ids are missing or malformed (a retry would never help)", async () => {
    for (const payload of [
      {},
      { messageId: MSG },
      { conversationId: CONV },
      { messageId: "x", conversationId: CONV },
      { messageId: MSG, conversationId: 5 },
    ]) {
      await expect(run(payload)).rejects.toBeInstanceOf(PermanentJobError);
    }
    expect(repo.rows).toHaveLength(0);
  });
});

describe("writeHandoverNotification (phase 28B-3b)", () => {
  const outbox = {
    enqueue: (
      _q: Queryable,
      e: { eventType: string; idempotencyKey: string; payload?: Record<string, unknown> },
    ) => Promise.resolve(void enqueued.push(e)),
  };
  const write = () =>
    writeHandoverNotification(
      {} as Queryable,
      { repo, outbox },
      { shopId: SHOP, conversationId: CONV, messageId: MSG },
    );

  it("writes one handover notification with a key per customer message, and a repeat writes no second one", async () => {
    await write();
    await write();
    expect(repo.rows).toHaveLength(1);
    expect(repo.rows[0]).toMatchObject({
      kind: "handover",
      conversation_id: CONV,
      dedupe_key: `handover:${MSG}`,
    });
  });
  it("writes the delivery event once, with the notification id only", async () => {
    await write();
    await write();
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]?.eventType).toBe("notification.deliver");
    expect(enqueued[0]?.payload).toEqual({ notificationId: repo.rows[0]?.id });
  });
  it("does not collide with the message notification of the same message (different key)", async () => {
    await run({ messageId: MSG, conversationId: CONV });
    await write();
    expect(repo.rows.map((r) => r.kind).sort()).toEqual(["handover", "message_received"]);
    expect(enqueued).toHaveLength(2);
  });
});
