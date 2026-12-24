import { RetryLaterError } from "../../jobs/errors.js";
import type { OutboxEventInput } from "../../jobs/outbox.js";
import type { OutboxHandler, OutboxHandlerEntry } from "../../jobs/registry.js";
import { HttpError } from "../../problem.js";
import type { PaymentsService } from "./service.js";

/**
 * Phase 109: the two events that make payments move without a person pressing a button.
 *  - `order.cancelled` (written by the acceptance service): the payments of that order that still wait are cancelled. Money already confirmed is not touched.
 *  - `payment.proof_picture` (written by the picture analysis job when a picture was read as a payment screenshot): the picture becomes the proof of the one
 *    manual payment of that customer that waits for it. It never confirms: the merchant confirms.
 * Events carry ids only. A version conflict is tried again later; anything else that the service refuses is a finished event (the reason is in the audit log
 * or the merchant sees the picture in the chat).
 */
export const PAYMENT_PROOF_EVENT = "payment.proof_picture";
export const ORDER_CANCELLED_EVENT = "order.cancelled";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** One key per message, so the repeats of a picture event write one row. Same thread as the chat (`conv:<id>`). */
export function paymentProofEvent(
  shopId: string,
  conversationId: string,
  messageId: string,
  mediaId: string,
): OutboxEventInput {
  return {
    shopId,
    eventType: PAYMENT_PROOF_EVENT,
    idempotencyKey: `${PAYMENT_PROOF_EVENT}:${messageId}`,
    aggregateType: "message",
    aggregateId: messageId,
    threadKey: `conv:${conversationId}`,
    payload: { messageId, conversationId, mediaId },
  };
}

const retryOnConflict = (err: unknown): never => {
  if (err instanceof HttpError && err.status === 409 && err.code === "version_conflict")
    throw new RetryLaterError("payment changed meanwhile");
  throw err;
};

export function createOrderCancelledPaymentHandler(
  service: Pick<PaymentsService, "cancelForOrder">,
): OutboxHandler {
  return async (ctx) => {
    const orderId = ctx.event.payload["order_id"];
    if (typeof orderId !== "string" || !UUID.test(orderId)) return;
    try {
      await service.cancelForOrder(ctx.shopId, orderId, "order_cancelled", ctx.event.id);
    } catch (err) {
      retryOnConflict(err);
    }
  };
}

export function createPaymentProofHandler(
  service: Pick<PaymentsService, "recordProofForPicture">,
): OutboxHandler {
  return async (ctx) => {
    const { conversationId, mediaId } = ctx.event.payload;
    if (
      typeof conversationId !== "string" ||
      !UUID.test(conversationId) ||
      typeof mediaId !== "string" ||
      !UUID.test(mediaId)
    )
      return;
    try {
      await service.recordProofForPicture(ctx.shopId, { conversationId, mediaId }, ctx.event.id);
    } catch (err) {
      retryOnConflict(err);
    }
  };
}

/** The worker registers these; the entry for `order.cancelled` replaces the acknowledge handler of phase 102. */
export function paymentEventHandlers(
  service: Pick<PaymentsService, "cancelForOrder" | "recordProofForPicture">,
): OutboxHandlerEntry[] {
  return [
    {
      eventType: ORDER_CANCELLED_EVENT,
      retry: { maxAttempts: 5, baseSeconds: 15, capSeconds: 300 },
      handler: createOrderCancelledPaymentHandler(service),
    },
    {
      eventType: PAYMENT_PROOF_EVENT,
      retry: { maxAttempts: 5, baseSeconds: 15, capSeconds: 300 },
      handler: createPaymentProofHandler(service),
    },
  ];
}
