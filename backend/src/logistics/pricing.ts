import { createHash } from "node:crypto";
import type { DeliveryRequest, PricedQuote, RateCardRow } from "./types.js";

const MAX_FEE_MINOR = 1_000_000_000;

/** Lower case, trimmed, single spaces, letters and digits only. "  Karachi. " and "karachi" are the same city. */
export function normalizePlace(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Weight rounded UP to the next half kilogram: the band a price depends on. */
export function weightBand(weightKg: number): number {
  return Math.ceil(weightKg * 2) / 2;
}

/**
 * Identifies "the same pricing question". Built only from coarse facts (no street, name or phone), so storing it is not
 * storing personal data. Same shop, same inputs, same fingerprint.
 */
export function requestFingerprint(req: DeliveryRequest): string {
  const parts = [
    req.country.toUpperCase(),
    normalizePlace(req.pickupCity),
    normalizePlace(req.city),
    normalizePlace(req.area ?? ""),
    String(weightBand(req.weightKg)),
    req.codAmountMinor > 0 ? "cod" : "prepaid",
    req.serviceLevel,
    req.currency.toUpperCase(),
  ];
  return createHash("sha256").update(parts.join("|")).digest("hex");
}

/**
 * The rate card that applies: active, same country, service level and currency, valid now, and the weight inside the
 * band (the upper limit is exclusive). The shop's own rate wins over the platform card; then the most specific band
 * (highest lower limit); then the newest.
 */
export function selectRateCard(
  cards: readonly RateCardRow[],
  courierKey: string,
  req: DeliveryRequest,
  now: Date,
): RateCardRow | null {
  const t = now.getTime();
  const fits = cards.filter(
    (c) =>
      c.active &&
      c.courier_key === courierKey &&
      c.country_code === req.country.toUpperCase() &&
      c.service_level === req.serviceLevel &&
      c.currency === req.currency.toUpperCase() &&
      Date.parse(c.valid_from) <= t &&
      (c.valid_to === null || t < Date.parse(c.valid_to)) &&
      req.weightKg >= c.weight_from_kg &&
      (c.weight_to_kg === null || req.weightKg < c.weight_to_kg),
  );
  fits.sort(
    (a, b) =>
      (a.source === b.source ? 0 : a.source === "shop_rate" ? -1 : 1) ||
      b.weight_from_kg - a.weight_from_kg ||
      Date.parse(b.valid_from) - Date.parse(a.valid_from),
  );
  return fits[0] ?? null;
}

/** Integer arithmetic only. Returns null when the result would leave the allowed range. */
export function priceFromCard(card: RateCardRow, req: DeliveryRequest): PricedQuote | null {
  const extraKg = Math.max(0, Math.ceil(req.weightKg - card.weight_from_kg));
  let fee = card.base_fee_minor + extraKg * card.per_kg_fee_minor;
  if (req.codAmountMinor > 0)
    fee += card.cod_fee_minor + Math.round((req.codAmountMinor * card.cod_fee_bp) / 10_000);
  if (!Number.isSafeInteger(fee) || fee < 0 || fee > MAX_FEE_MINOR) return null;
  return {
    feeMinor: fee,
    etaMinMinutes: card.eta_min_minutes,
    etaMaxMinutes: card.eta_max_minutes,
    source: card.source,
  };
}
