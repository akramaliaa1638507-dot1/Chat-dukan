import { RetryLaterError } from "../../jobs/errors.js";
import type { OutboxHandler, OutboxHandlerEntry } from "../../jobs/registry.js";
import { HttpError } from "../../problem.js";
import type { FulfilmentService } from "../orders/fulfilment.js";
import type { PaymentsService } from "../payments/service.js";

/**
 * The events the delivery service writes (phase 117) and who listens.
 * Phase 118: all six were acknowledged by handlers that do nothing, so none retried and died.
 * Phase 119 (old name 39, part 3c): four have real listeners. The order and the payment react; the delivery module never writes an order or a payment itself.
 *   - `delivery.booked` and `delivery.status_changed` (picked up, on the way): the order `confirmed` -> `fulfilling`.
 *   - `delivery.delivered`: the order is `fulfilling` (also when a courier skipped steps), its stock holds become a sale, and it is completed when a payment is already confirmed.
 *   - `delivery.cod_settled`: the pending cash on delivery payment is confirmed when the collected cash covers it, then the order is completed when paid.
 * `delivery.requested` and `delivery.failed` stay acknowledged: a failed delivery changes nothing on the order (the merchant decides a new delivery or a cancellation).
 * Events carry ids and small facts only. Every step is safe to repeat. A version conflict is tried again later; any other refusal of a service ends the event with the
 * reason in the audit log.
 */
export const DELIVERY_EVENT_TYPES = [
  "delivery.requested",
  "delivery.booked",
  "delivery.status_changed",
  "delivery.failed",
  "delivery.delivered",
  "delivery.cod_settled",
] as const;

/** Types that have a real listener since phase 119; they are not acknowledged here. */
export const DELIVERY_EVENT_TYPES_WITH_LISTENER: readonly string[] = [
  "delivery.booked",
  "delivery.status_changed",
  "delivery.delivered",
  "delivery.cod_settled",
];

export const deliveryEventAckHandlers: readonly OutboxHandlerEntry[] = DELIVERY_EVENT_TYPES.filter(
  (t) => !DELIVERY_EVENT_TYPES_WITH_LISTENER.includes(t),
).map((eventType) => ({ eventType, handler: async () => undefined }));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const retry = { maxAttempts: 5, baseSeconds: 15, capSeconds: 300 };

const retryOnConflict = async (run: () => Promise<unknown>): Promise<void> => {
  try {
    await run();
  } catch (err) {
    if (err instanceof HttpError && err.status === 409 && err.code === "version_conflict")
      throw new RetryLaterError("order or payment changed meanwhile");
    // An order that is gone is not an error of the event; anything else is for the retry policy.
    if (err instanceof HttpError && err.status === 404) return;
    throw err;
  }
};

export function deliveryEventHandlers(deps: {
  fulfilment: Pick<FulfilmentService, "startFulfilling" | "commitDelivered" | "completeIfPaid">;
  payments: Pick<PaymentsService, "confirmCodForDelivery">;
}): OutboxHandlerEntry[] {
  const { fulfilment, payments } = deps;
  const ids = (p: Record<string, unknown>): { orderId: string; deliveryId: string } | null => {
    const o = p["order_id"];
    const d = p["delivery_id"];
    return typeof o === "string" && UUID.test(o) && typeof d === "string" && UUID.test(d)
      ? { orderId: o, deliveryId: d }
      : null;
  };
  const started: OutboxHandler = async (ctx) => {
    const i = ids(ctx.event.payload);
    if (!i) return;
    await retryOnConflict(() => fulfilment.startFulfilling(ctx.shopId, i.orderId, ctx.event.id));
  };
  const statusChanged: OutboxHandler = async (ctx) => {
    const status = ctx.event.payload["status"];
    if (status === "picked_up" || status === "in_transit") await started(ctx);
  };
  const delivered: OutboxHandler = async (ctx) => {
    const i = ids(ctx.event.payload);
    if (!i) return;
    await retryOnConflict(async () => {
      await fulfilment.startFulfilling(ctx.shopId, i.orderId, ctx.event.id);
      await fulfilment.commitDelivered(ctx.shopId, i.orderId, ctx.event.id);
      await fulfilment.completeIfPaid(ctx.shopId, i.orderId, ctx.event.id);
    });
  };
  const settled: OutboxHandler = async (ctx) => {
    const i = ids(ctx.event.payload);
    const collected = ctx.event.payload["cod_collected_minor"];
    if (!i || typeof collected !== "number") return;
    await retryOnConflict(async () => {
      await payments.confirmCodForDelivery(
        ctx.shopId,
        i.orderId,
        { deliveryId: i.deliveryId, collectedMinor: collected },
        ctx.event.id,
      );
      await fulfilment.completeIfPaid(ctx.shopId, i.orderId, ctx.event.id);
    });
  };
  return [
    { eventType: "delivery.booked", retry, handler: started },
    { eventType: "delivery.status_changed", retry, handler: statusChanged },
    { eventType: "delivery.delivered", retry, handler: delivered },
    { eventType: "delivery.cod_settled", retry, handler: settled },
  ];
}
