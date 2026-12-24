import type { OutboxEventInput } from "../../../jobs/outbox.js";

/** The outbox event that asks for the analysis of ONE stored customer picture (phase 32B). Ids only; the picture and what was read from it never enter the outbox. */
export const IMAGE_ANALYZE_EVENT = "ai.analyze_image";

/**
 * Written by the WhatsApp handler once the file of a picture is stored (or can no longer be stored). One key per message, so the repeats
 * of a webhook event write ONE row. Same thread key as the reply and its send (`conv:<id>`).
 */
export function imageAnalyzeEvent(
  shopId: string,
  conversationId: string,
  messageId: string,
): OutboxEventInput {
  return {
    shopId,
    eventType: IMAGE_ANALYZE_EVENT,
    idempotencyKey: `${IMAGE_ANALYZE_EVENT}:${messageId}`,
    aggregateType: "message",
    aggregateId: messageId,
    threadKey: `conv:${conversationId}`,
    payload: { messageId, conversationId },
  };
}
