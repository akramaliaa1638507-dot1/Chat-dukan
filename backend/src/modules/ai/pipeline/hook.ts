import type { Queryable } from "../../../db/pool.js";
import type { OutboxEventInput } from "../../../jobs/outbox.js";
import type { AfterStore } from "../../conversations/inbound.js";
import { CUSTOMER_TURN_EVENT } from "./events.js";

/**
 * The outbox event for one stored customer message that the AI may answer (phase 28B-2). Written by the inbound service (as part of its
 * `afterStore` hook) INSIDE the transaction of the message, so the event exists if and only if the message does; the key makes a repeated
 * message write one event. The thread key is the one the WhatsApp send uses (`conv:<id>`), so the turn and its send never overlap
 * and two messages of one conversation are answered one after the other.
 */
export function customerTurnEvent(
  shopId: string,
  conversationId: string,
  messageId: string,
): OutboxEventInput {
  return {
    shopId,
    eventType: CUSTOMER_TURN_EVENT,
    idempotencyKey: `${CUSTOMER_TURN_EVENT}:${messageId}`,
    aggregateType: "message",
    aggregateId: messageId,
    threadKey: `conv:${conversationId}`,
    payload: { messageId, conversationId },
  };
}

/**
 * The second event for a VOICE NOTE (phase 31B): the first one (`customerTurnEvent`, written when the message is stored) finds no
 * transcript yet and does nothing. The transcription job writes this one after the transcript is stored (`unreadable` false) or when the
 * note cannot be read (`unreadable` true: the reply turn then stores the fixed text and hands the conversation to a person). Its own key,
 * so the first event's key never blocks it; the reply is keyed by the message, so a second answer is impossible.
 */
export function voiceTurnEvent(
  shopId: string,
  conversationId: string,
  messageId: string,
  unreadable: boolean,
): OutboxEventInput {
  return {
    shopId,
    eventType: CUSTOMER_TURN_EVENT,
    idempotencyKey: `${CUSTOMER_TURN_EVENT}.voice:${messageId}`,
    aggregateType: "message",
    aggregateId: messageId,
    threadKey: `conv:${conversationId}`,
    payload: { messageId, conversationId, unreadable },
  };
}

/**
 * The second event for a PICTURE (phase 32B), the same idea as `voiceTurnEvent`: the first event finds no analysis yet and does nothing;
 * the analysis job writes this one after the analysis is stored (`unreadable` false) or when the picture cannot be read (`unreadable`
 * true: the reply turn then stores the fixed text and hands the conversation to a person). Its own key.
 */
export function imageTurnEvent(
  shopId: string,
  conversationId: string,
  messageId: string,
  unreadable: boolean,
): OutboxEventInput {
  return {
    shopId,
    eventType: CUSTOMER_TURN_EVENT,
    idempotencyKey: `${CUSTOMER_TURN_EVENT}.image:${messageId}`,
    aggregateType: "message",
    aggregateId: messageId,
    threadKey: `conv:${conversationId}`,
    payload: { messageId, conversationId, unreadable },
  };
}

/** Hook for `createInboundService({ afterStore })`. Writes nothing for a throttled sender or a conversation whose AI is not `on` (`aiAllowed` false). */
export function aiTurnOnStoredMessage(outbox: {
  enqueue(q: Queryable, input: OutboxEventInput): Promise<unknown>;
}): AfterStore {
  return async (q, e) => {
    if (!e.aiAllowed) return;
    await outbox.enqueue(q, customerTurnEvent(e.shopId, e.conversationId, e.messageId));
  };
}

/** Runs the hooks one after the other, in the same transaction. The first one that throws stops the rest and rolls the message back, as for a single hook. */
export function composeAfterStore(...hooks: AfterStore[]): AfterStore {
  return async (q, e) => {
    for (const h of hooks) await h(q, e);
  };
}
