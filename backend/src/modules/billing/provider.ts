/**
 * Phase 233: the ONE place a payment provider plugs into our subscription billing (docs/23). Webhooks wired in phase 234.
 * A new provider is one new file that implements BillingProvider, plus its rows in billing_plan_prices.
 * Plans, limits, usage, screens and the database function stay as they are.
 */
import type { Queryable } from "../../db/pool.js";
import type { SubscriptionStatus } from "./plan-rules.js";

/** A provider's event, translated to our words. Nothing provider specific goes past this type. */
export interface BillingEvent {
  eventRef: string;
  occurredAt: string;
  shopId: string;
  subscriptionRef: string;
  priceRef: string;
  status: SubscriptionStatus;
  periodStart: string;
  periodEnd: string;
  graceUntil: string | null;
}

export interface ManageLinks {
  update_payment_url: string | null;
  cancel_url: string | null;
}

export interface BillingProvider {
  /** Lower case, for example "paddle". */
  readonly key: string;
  /** Check the signature over the RAW body. Must be true before parse is used. */
  verify(rawBody: Buffer, headers: Readonly<Record<string, string | undefined>>, nowMs: number): boolean;
  /** null: a genuine event that does not change a subscription. Throws on a body it cannot understand. */
  parse(rawBody: Buffer): BillingEvent | null;
  /** The provider's payment page for this shop and price. The provider must send shopId back in its events. */
  checkoutUrl?(input: { shopId: string; priceRef: string }): Promise<string>;
  /** The provider's pages to change the card or cancel. */
  manageLinks?(subscriptionRef: string): Promise<ManageLinks>;
}

export type ApplyOutcome = "applied" | "duplicate" | "stale" | "other_subscription" | "unknown_shop" | "unknown_price";

export async function applyBillingEvent(q: Queryable, provider: string, e: BillingEvent): Promise<ApplyOutcome> {
  const { rows } = await q.query<{ outcome: ApplyOutcome }>(
    "select private.apply_billing_event($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) as outcome",
    [provider, e.eventRef, e.occurredAt, e.shopId, e.subscriptionRef, e.priceRef, e.status, e.periodStart, e.periodEnd, e.graceUntil],
  );
  const outcome = rows[0]?.outcome;
  if (!outcome) throw new Error("apply_billing_event gave no result");
  return outcome;
}
