/**
 * Outbox events of courier booking (phase 172). Payloads carry ids only.
 * `courier.dispatch` { delivery_id }: a person asks to book a courier delivery. Its writer is the dispatch route (phase 174).
 * `courier.book` { job_id }: one booking call. `courier.settle` { job_id }: ask the courier about an unknown outcome. Never books.
 */
export const COURIER_DISPATCH_EVENT = "courier.dispatch";
export const COURIER_BOOK_EVENT = "courier.book";
export const COURIER_SETTLE_EVENT = "courier.settle";
/** A merchant's actions on a job (phase 174). Written by the API, done by the worker. */
export const COURIER_RETRY_EVENT = "courier.retry";
export const COURIER_CANCEL_EVENT = "courier.cancel";
export const COURIER_CASH_EVENT = "courier.cash";
