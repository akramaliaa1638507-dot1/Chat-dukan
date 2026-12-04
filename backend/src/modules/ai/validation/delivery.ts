import { normalizePlace } from "../../../logistics/pricing.js";

/**
 * Delivery coverage and payment availability (phase 27-2). PURE over rows the repo read. The "zone" is the CITY, from data that already
 * exists: the shop's delivery methods, the couriers the shop switched on and where each courier serves (`courier_serviceability`, a city or
 * the whole country). Own riders have no zone table yet, so a shop with own riders is treated as covering every city (brief item 289,
 * owner to confirm). The only payment method that exists in the data is cash on delivery; others arrive with the payment phases.
 */
export type DeliveryMethod = "own_riders" | "couriers";

export interface CourierCoverage {
  courierKey: string;
  /** Lower case normalised city, or null for the whole country. */
  city: string | null;
  codSupported: boolean;
}

export interface DeliveryFacts {
  methods: readonly DeliveryMethod[];
  /** Only couriers the shop has ENABLED, active rows, same country and level (the repo filtered them). */
  coverage: readonly CourierCoverage[];
  /** `shop_delivery_policies.cod_allowed`; a shop without a policy row allows it (the column default). */
  codAllowed: boolean;
}

export interface DeliveryCheck {
  covered: boolean;
  via: DeliveryMethod[];
  /** Cash on delivery is possible to this city: the policy allows it AND own riders or a covering courier handle it. */
  codPossible: boolean;
}

/** Same normalisation as the courier code, so "  Karachi. " and "karachi" are one city. */
export const cityKey = (city: string): string => normalizePlace(city);

export function checkDelivery(city: string, f: DeliveryFacts): DeliveryCheck {
  const key = cityKey(city);
  const via: DeliveryMethod[] = [];
  let codPossible = false;
  if (f.methods.includes("own_riders")) {
    via.push("own_riders");
    // Own riders collect cash themselves.
    codPossible = true;
  }
  if (f.methods.includes("couriers")) {
    const here = f.coverage.filter((c) => c.city === null || c.city === key);
    if (here.length > 0) {
      via.push("couriers");
      if (here.some((c) => c.codSupported)) codPossible = true;
    }
  }
  return { covered: via.length > 0, via, codPossible: codPossible && f.codAllowed };
}

export type PaymentMethod = "cash_on_delivery";

/** What the customer may be offered for this order. Empty means none: the order cannot go on, a person must look. */
export function availablePayments(d: DeliveryCheck): PaymentMethod[] {
  return d.covered && d.codPossible ? ["cash_on_delivery"] : [];
}
