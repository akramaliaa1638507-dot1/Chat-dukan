/**
 * Courier and last-mile logistics contract (phase 13, rule B). NOTHING in this folder calls a real provider yet. It fixes
 * the shape every provider adapter must have, so that in two or three years a new provider (a ride-hailing or parcel
 * service, an international carrier with webhooks) is ONE adapter file plus ONE row in `public.couriers`, with no change to
 * the core tables or to the order and dispatch services, which only talk to this interface.
 *
 * Rules every adapter obeys (brief 1 and 3.11):
 *  - No call to a provider inside a database transaction.
 *  - Provider specific data goes into `provider_data` (jsonb in the shipment tables of phases 39 and 40), never into columns.
 *  - Webhooks: the signature is verified on the RAW body, the event gets a stable id (idempotency), and an event may arrive
 *    more than once or out of order; the status machine below only moves forward.
 *  - Credentials come from the encrypted credential store (phase 6), never from code or from the client.
 */

/** The one status vocabulary of the platform. Provider statuses are mapped onto it by the adapter. */
export const SHIPMENT_STATUSES = [
  "requested",
  "assigned",
  "picked_up",
  "in_transit",
  "delivered",
  "failed",
  "returned",
  "cancelled",
] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

/** Capability flags (also stored in `couriers.capabilities`). The set is open: a new flag needs no migration. */
export const COURIER_CAPABILITIES = ["quote", "create_shipment", "cancel", "track", "webhook", "booking_lookup", "idempotent_booking", "proof_of_delivery", "cod_collection", "live_location"] as const;
export type CourierCapability = (typeof COURIER_CAPABILITIES)[number];

/** Places are plain data. Coordinates are optional because many addresses in the target markets are text only. */
export interface Place {
  /** ISO 3166-1 alpha-2. */
  country: string;
  city?: string;
  /** Free text address as the customer wrote it. */
  line: string;
  lat?: number;
  lng?: number;
  contact_name?: string;
  contact_phone?: string;
}

export interface ShipmentRequest {
  /** Our shipment id: the idempotency key sent to the provider so a retry never books twice. */
  shipment_id: string;
  shop_id: string;
  pickup: Place;
  dropoff: Place;
  /** Cash to collect on delivery, in minor units of `currency` (0 when prepaid). */
  cod_amount_minor: number;
  currency: string;
  /** Free text for the rider. */
  note?: string;
  /** Parcel facts; every field optional because providers differ in what they ask. */
  parcel?: { weight_kg?: number; items?: number };
}

/**
 * What a price and ETA depend on. Coarse on purpose: no street, name or phone, so a quote request carries no personal
 * data and can be stored and compared safely (migration 11, delivery_quotes).
 */
export interface QuoteRequest {
  country: string;
  city: string;
  area?: string;
  pickup_city: string;
  weight_kg: number;
  cod_amount_minor: number;
  currency: string;
  service_level: string;
}

export interface QuoteResult {
  fee_minor: number;
  currency: string;
  eta_minutes?: number;
}

export interface ShipmentResult {
  /** The provider's id for the shipment; stored with the shipment. */
  external_id: string;
  status: ShipmentStatus;
  tracking_url?: string;
  /** Anything else the provider returned, kept as is. */
  provider_data?: Record<string, unknown>;
}

/** What a webhook says, in our vocabulary. */
export interface ShipmentEvent {
  /** Stable id of the event at the provider; the inbox (phase 17) drops a second copy. */
  event_id: string;
  external_id: string;
  status: ShipmentStatus;
  /** When the provider says it happened (ISO 8601). */
  occurred_at: string;
  /** Cash the courier says it collected, in minor units. Only when the courier reports it. */
  collected_minor?: number;
  provider_data?: Record<string, unknown>;
}

/** Credentials the adapter needs, already decrypted by the caller for this one call. */
export interface CourierCredentials {
  [field: string]: string;
}

export interface CourierAdapter {
  /** Same as `couriers.adapter_key`. */
  readonly key: string;
  readonly capabilities: ReadonlySet<CourierCapability>;
  /** Optional operations exist only when the matching capability is declared. */
  quote?(req: QuoteRequest, creds: CourierCredentials): Promise<QuoteResult>;
  createShipment?(req: ShipmentRequest, creds: CourierCredentials): Promise<ShipmentResult>;
  /**
   * Asks the provider whether it already holds a booking with OUR reference (`ShipmentRequest.shipment_id`). This is how an
   * uncertain booking (timeout, lost answer) is settled before anything is booked again. Only a definite "not found" from a
   * successful call counts as not found; a failed lookup is still uncertain. Declared as the `booking_lookup` capability.
   */
  findShipmentByReference?(reference: string, creds: CourierCredentials): Promise<{ found: boolean; external_id?: string; status?: ShipmentStatus }>;
  cancelShipment?(externalId: string, creds: CourierCredentials): Promise<{ status: ShipmentStatus }>;
  track?(externalId: string, creds: CourierCredentials): Promise<{ status: ShipmentStatus; provider_data?: Record<string, unknown> }>;
  /** True only when the signature of the RAW body is valid (constant time compare inside). Never throws for bad input. */
  verifyWebhook?(headers: Record<string, string | undefined>, rawBody: Buffer, secret: string): boolean;
  /** The courier's account id a webhook is for, read WITHOUT trusting it: it only chooses which secret to check. */
  webhookAccount?(headers: Record<string, string | undefined>, rawBody: Buffer): string | null;
  /** Turns a verified webhook body into events. Never trusts amounts or ids without the caller checking the shipment. */
  parseWebhook?(headers: Record<string, string | undefined>, rawBody: Buffer): ShipmentEvent[];
}

/** Which operation each capability promises. Used by the contract check. */
export const CAPABILITY_OPERATION: Partial<Record<CourierCapability, keyof CourierAdapter>> = {
  quote: "quote",
  create_shipment: "createShipment",
  cancel: "cancelShipment",
  booking_lookup: "findShipmentByReference",
  track: "track",
  webhook: "verifyWebhook",
};

/**
 * The status machine. A late or duplicate event must never move a shipment backwards or out of a final state.
 * `delivered`, `failed`, `returned` and `cancelled` are final.
 */
const NEXT: Record<ShipmentStatus, readonly ShipmentStatus[]> = {
  requested: ["assigned", "picked_up", "in_transit", "delivered", "failed", "cancelled"],
  assigned: ["picked_up", "in_transit", "delivered", "failed", "cancelled"],
  picked_up: ["in_transit", "delivered", "failed", "returned"],
  in_transit: ["delivered", "failed", "returned"],
  delivered: [],
  failed: ["returned"],
  returned: [],
  cancelled: [],
};

export function canMoveShipment(from: ShipmentStatus, to: ShipmentStatus): boolean {
  return from === to ? false : NEXT[from].includes(to);
}

export function isFinalShipmentStatus(s: ShipmentStatus): boolean {
  return NEXT[s].length === 0;
}
