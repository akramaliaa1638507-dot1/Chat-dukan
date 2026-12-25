import type { CourierAdapter } from "./adapter.js";

/**
 * The part of the courier contract that booking needs (phase 171). A real adapter must say when it is SURE that nothing was booked by
 * throwing `BookingRefused`. Every other error (timeout, dropped connection, unreadable answer) means "we do not know".
 */
export class BookingRefused extends Error {
  constructor(
    /** Short code for the history: small letters, digits, underscore. */
    readonly code: string,
    /** True when the same courier may accept a later try (busy, rate limit). */
    readonly retryable: boolean,
  ) {
    super(`booking refused: ${code}`);
    this.name = "BookingRefused";
  }
}

export type BookingAdapter = CourierAdapter & Required<Pick<CourierAdapter, "createShipment">>;

export const canBook = (a: CourierAdapter): a is BookingAdapter => a.capabilities.has("create_shipment") && typeof a.createShipment === "function";
