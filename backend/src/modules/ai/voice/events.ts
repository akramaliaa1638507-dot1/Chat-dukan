import type { OutboxEventInput } from "../../../jobs/outbox.js";

/** The outbox event that asks for the transcript of ONE stored voice note (phase 31B). Ids only; the audio and the text never enter the outbox. */
export const VOICE_TRANSCRIBE_EVENT = "ai.transcribe";

/**
 * Written by the WhatsApp handler once the file of a voice note is stored (or can no longer be stored). One key per message, so the
 * repeats of a webhook event write ONE row. The thread key is the one of the reply and its send (`conv:<id>`), so the voice note and
 * the messages around it are answered one after the other.
 */
export function voiceTranscribeEvent(
  shopId: string,
  conversationId: string,
  messageId: string,
): OutboxEventInput {
  return {
    shopId,
    eventType: VOICE_TRANSCRIBE_EVENT,
    idempotencyKey: `${VOICE_TRANSCRIBE_EVENT}:${messageId}`,
    aggregateType: "message",
    aggregateId: messageId,
    threadKey: `conv:${conversationId}`,
    payload: { messageId, conversationId },
  };
}
