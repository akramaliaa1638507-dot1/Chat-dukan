import { PermanentJobError } from "../../jobs/errors.js";
import type { OutboxHandler } from "../../jobs/registry.js";
import type { Queryable } from "../../db/pool.js";
import type { OutboxEventInput } from "../../jobs/outbox.js";
import { DELIVER_NOTIFICATION_EVENT, NOTIFY_MESSAGE_EVENT } from "./events.js";
import type { NotificationsRepo } from "./repo.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * The outbox event for one stored customer message. Called by the inbound service (as its `afterStore` hook) INSIDE the same transaction
 * as the message, so the event exists if and only if the message does. The key makes a repeated message write one event.
 */
export function messageReceivedEvent(
  shopId: string,
  conversationId: string,
  messageId: string,
): OutboxEventInput {
  return {
    shopId,
    eventType: NOTIFY_MESSAGE_EVENT,
    idempotencyKey: `notify.message:${messageId}`,
    aggregateType: "message",
    aggregateId: messageId,
    payload: { messageId, conversationId },
  };
}

/**
 * Hook for `createInboundService({ afterStore })`. Enqueues nothing for a throttled sender (a flood must not become a flood of notifications).
 */
export function notifyOnStoredMessage(outbox: {
  enqueue(q: Queryable, input: OutboxEventInput): Promise<unknown>;
}) {
  return async (
    q: Queryable,
    e: { shopId: string; conversationId: string; messageId: string; throttled: boolean },
  ): Promise<void> => {
    if (e.throttled) return;
    await outbox.enqueue(q, messageReceivedEvent(e.shopId, e.conversationId, e.messageId));
  };
}

/**
 * Phase 28B-3b: the AI gave a conversation to a person. Writes the `handover` notification and the event that sends it outside the app,
 * on the transaction the caller already has open (the same one that stores the fixed reply and sets `ai_mode` to `human`), so the three
 * exist together or not at all. One key per customer message: a repeated job writes nothing more. Ids only; no customer words.
 */
export async function writeHandoverNotification(
  q: Queryable,
  deps: {
    repo: Pick<NotificationsRepo, "insert">;
    outbox: { enqueue(q: Queryable, input: OutboxEventInput): Promise<unknown> };
  },
  e: { shopId: string; conversationId: string; messageId: string },
): Promise<void> {
  const id = await deps.repo.insert(q, e.shopId, {
    kind: "handover",
    conversationId: e.conversationId,
    dedupeKey: `handover:${e.messageId}`,
  });
  if (id === null) return;
  await deps.outbox.enqueue(q, {
    shopId: e.shopId,
    eventType: DELIVER_NOTIFICATION_EVENT,
    idempotencyKey: `notify.deliver:${id}`,
    aggregateType: "notification",
    aggregateId: id,
    payload: { notificationId: id },
  });
}

/** The worker side: writes the notification row (idempotent) and the event that sends it outside the app. Ids only; the customer's words are never read here. */
export function createNotifyMessageHandler(deps: { repo: NotificationsRepo }): OutboxHandler {
  return async (ctx) => {
    const messageId = ctx.event.payload["messageId"];
    const conversationId = ctx.event.payload["conversationId"];
    if (
      typeof messageId !== "string" ||
      !UUID.test(messageId) ||
      typeof conversationId !== "string" ||
      !UUID.test(conversationId)
    ) {
      throw new PermanentJobError("notification event without valid ids");
    }
    // The notification and the event that sends it outside the app are written in ONE transaction. A repeated job finds the key used and writes nothing more.
    await ctx.inTx(async (q) => {
      const id = await deps.repo.insert(q, ctx.shopId, {
        kind: "message_received",
        conversationId,
        dedupeKey: `message:${messageId}`,
      });
      if (id === null) return;
      await ctx.outbox.enqueue(q, {
        shopId: ctx.shopId,
        eventType: DELIVER_NOTIFICATION_EVENT,
        idempotencyKey: `notify.deliver:${id}`,
        aggregateType: "notification",
        aggregateId: id,
        payload: { notificationId: id },
      });
    });
  };
}
