import { checkAddress } from "./address.js";
import type { AddressCheck, AddressDraft, AddressField, AddressRules } from "./address.js";
import { availablePayments, checkDelivery } from "./delivery.js";
import type { DeliveryCheck, DeliveryFacts, PaymentMethod } from "./delivery.js";

/**
 * A question or a hand-over the backend needs. FACTS ONLY (no customer text): the reply in phase 28 is written from them.
 * `handover` kinds mean the AI must not keep asking: a person of the shop has to look (docs/02 section 14, safe fallback).
 */
export type ContextClarification =
  | { kind: "address_missing"; fields: AddressField[] }
  | { kind: "address_too_short"; fields: AddressField[] }
  | { kind: "address_too_long"; fields: string[] }
  | { kind: "delivery_not_covered"; city: string }
  | { kind: "no_delivery_method" }
  | { kind: "no_payment_method"; reason: "cod_not_allowed" | "cod_not_possible_here" };

export interface ContextCheck {
  address: AddressCheck;
  /** Null until the address has a usable city (nothing can be said about delivery without one). */
  delivery: DeliveryCheck | null;
  payments: PaymentMethod[];
  clarifications: ContextClarification[];
  /** The shop cannot deliver at all or offers no way to pay: a person must look. */
  handover: boolean;
  /** Address complete, city covered, at least one payment method. NOT a confirmation: the customer still confirms the summary (stage 5). */
  ready: boolean;
}

/** Stage 4 for the address side of one order, PURE over the facts it is given. Order of questions: address, then delivery, then payment. */
export function checkOrderContext(
  draft: AddressDraft,
  rules: AddressRules,
  facts: DeliveryFacts,
): ContextCheck {
  const address = checkAddress(draft, rules);
  const clarifications: ContextClarification[] = [];
  if (address.missing.length > 0)
    clarifications.push({ kind: "address_missing", fields: address.missing });
  if (address.tooShort.length > 0)
    clarifications.push({ kind: "address_too_short", fields: address.tooShort });
  if (address.tooLong.length > 0)
    clarifications.push({ kind: "address_too_long", fields: address.tooLong });

  let handover = false;
  if (facts.methods.length === 0) {
    handover = true;
    clarifications.push({ kind: "no_delivery_method" });
  }
  const cityOk =
    !address.missing.includes("city") &&
    !address.tooShort.includes("city") &&
    !address.tooLong.includes("city");
  const city = (draft.city ?? "").replace(/\s+/g, " ").trim();
  const delivery = cityOk && facts.methods.length > 0 ? checkDelivery(city, facts) : null;
  if (delivery && !delivery.covered) clarifications.push({ kind: "delivery_not_covered", city });
  const payments = delivery ? availablePayments(delivery) : [];
  if (delivery && delivery.covered && payments.length === 0) {
    handover = true;
    clarifications.push({
      kind: "no_payment_method",
      reason: facts.codAllowed ? "cod_not_possible_here" : "cod_not_allowed",
    });
  }
  return {
    address,
    delivery,
    payments,
    clarifications,
    handover,
    ready: address.complete && delivery !== null && delivery.covered && payments.length > 0,
  };
}
