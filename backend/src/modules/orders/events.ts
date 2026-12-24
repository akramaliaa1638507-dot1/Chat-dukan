import type { OutboxHandlerEntry } from "../../jobs/registry.js";

/**
 * Phase 102: the events the acceptance service writes (phase 101) and who listens. Nobody does yet: the merchant notification, the customer message
 * and the delivery start are later phases. Without a handler the outbox retries a row and then dead-letters it, so until those phases exist each
 * type has an explicit ACKNOWLEDGE handler: it reads nothing, writes nothing and completes the row. A later phase REPLACES the entry of its type (the
 * registry refuses a type registered twice, so the replacement removes the entry here at the same time).
 */
export const ORDER_EVENT_TYPES = [
  "order.accepted",
  "order.awaiting_approval",
  "order.cancelled",
] as const;

/** Types that have a real listener since phase 109 (the payments module cancels the waiting payments of a cancelled order); they are not acknowledged here. */
export const ORDER_EVENT_TYPES_WITH_LISTENER: readonly string[] = ["order.cancelled"];

export const orderEventAckHandlers: readonly OutboxHandlerEntry[] = ORDER_EVENT_TYPES.filter(
  (t) => !ORDER_EVENT_TYPES_WITH_LISTENER.includes(t),
).map((eventType) => ({ eventType, handler: async () => undefined }));
