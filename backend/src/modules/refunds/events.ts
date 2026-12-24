import { RetryLaterError } from "../../jobs/errors.js";
import type { OutboxHandler } from "../../jobs/registry.js";
import { HttpError } from "../../problem.js";
import type { RefundsService } from "./service.js";

/**
 * Phase 114: `order.cancelled` (written by the acceptance service) also asks for refund requests: money that was already confirmed for the order is not
 * given back by itself, a request is opened for the merchant to approve or reject. The payment module's own handler (phase 109) cancels the payments that
 * still wait. The registry takes ONE handler per event type, so the worker runs both through `combineOutboxHandlers`. Events carry ids only.
 */
export const ORDER_CANCELLED_REFUND_EVENT = "order.cancelled";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createOrderCancelledRefundHandler(
  service: Pick<RefundsService, "openForCancelledOrder">,
): OutboxHandler {
  return async (ctx) => {
    const orderId = ctx.event.payload["order_id"];
    if (typeof orderId !== "string" || !UUID.test(orderId)) return;
    try {
      await service.openForCancelledOrder(ctx.shopId, orderId);
    } catch (err) {
      if (err instanceof HttpError && err.status === 409 && err.code === "version_conflict")
        throw new RetryLaterError("payment changed meanwhile");
      throw err;
    }
  };
}

/** Runs the handlers one after the other; the first that throws stops the event, which is tried again later. Every handler is safe to run twice. */
export const combineOutboxHandlers =
  (...handlers: OutboxHandler[]): OutboxHandler =>
  async (ctx) => {
    for (const h of handlers) await h(ctx);
  };
