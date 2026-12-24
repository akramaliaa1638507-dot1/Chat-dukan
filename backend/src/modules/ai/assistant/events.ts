import type { OutboxEventInput } from "../../../jobs/outbox.js";
import { assistantThreadKey } from "../runtime/merchant-prepare.js";

/**
 * The outbox event that asks for one assistant run for one stored user message of a thread (phase 33B-2). Ids only: the text is read inside
 * the shop's transaction. Written by the API in the SAME transaction as the message, so the event exists if and only if the message does.
 * The key is one per message (a repeated send, or a replay of the same idempotency key, writes one event). The thread key is the thread's,
 * so two starts for one thread never run at the same time, and the second sees the first run and waits (see `start.ts`).
 */
export const ASSISTANT_MESSAGE_EVENT = "ai.assistant_message";

export function assistantMessageEvent(
  shopId: string,
  threadId: string,
  messageId: string,
): OutboxEventInput {
  return {
    shopId,
    eventType: ASSISTANT_MESSAGE_EVENT,
    idempotencyKey: `${ASSISTANT_MESSAGE_EVENT}:${messageId}`,
    aggregateType: "assistant_message",
    aggregateId: messageId,
    threadKey: assistantThreadKey(threadId),
    payload: { threadId, messageId },
  };
}
