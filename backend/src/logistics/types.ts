/** Shared types of the logistics rules (phase 40A). Money is integer minor units, time is ISO text or Date as noted. */

export type SelectionReason =
  | "best_score"
  | "preferred_courier"
  | "only_option"
  | "alternative_after_failure"
  | "policy_blocked"
  | "none_serviceable"
  | "manual";

export type RejectReason =
  | "not_serviceable"
  | "cod_not_supported"
  | "cod_not_allowed"
  | "too_heavy"
  | "no_price"
  | "fee_over_limit"
  | "fee_over_order_share"
  | "daily_limit_reached"
  | "excluded";

export interface DeliveryRequest {
  country: string;
  city: string;
  area?: string;
  pickupCity: string;
  weightKg: number;
  codAmountMinor: number;
  /** Value of the goods, for the "fee may not exceed a share of the order" rule. */
  orderValueMinor: number;
  currency: string;
  serviceLevel: string;
}

export interface RateCardRow {
  source: "shop_rate" | "rate_card";
  courier_key: string;
  country_code: string;
  service_level: string;
  weight_from_kg: number;
  weight_to_kg: number | null;
  currency: string;
  base_fee_minor: number;
  per_kg_fee_minor: number;
  cod_fee_minor: number;
  cod_fee_bp: number;
  eta_min_minutes: number;
  eta_max_minutes: number;
  valid_from: string;
  valid_to: string | null;
  active: boolean;
}

export interface PricedQuote {
  feeMinor: number;
  etaMinMinutes: number;
  etaMaxMinutes: number;
  source: "shop_rate" | "rate_card" | "provider_api";
  providerQuoteRef?: string;
}

export interface PolicyRow {
  weight_price: number;
  weight_eta: number;
  weight_reliability: number;
  preferred_courier_key: string | null;
  max_delivery_fee_minor: number | null;
  max_fee_bp_of_order: number | null;
  daily_spend_limit_minor: number | null;
  approval_above_fee_minor: number | null;
  auto_dispatch: boolean;
  allow_alternative_provider: boolean;
  max_booking_attempts: number;
  cod_allowed: boolean;
}

/** What the database says when a shop has not saved a policy yet. Matches the column defaults of migration 11. */
export const DEFAULT_POLICY: PolicyRow = {
  weight_price: 50,
  weight_eta: 30,
  weight_reliability: 20,
  preferred_courier_key: null,
  max_delivery_fee_minor: null,
  max_fee_bp_of_order: null,
  daily_spend_limit_minor: null,
  approval_above_fee_minor: null,
  auto_dispatch: false,
  allow_alternative_provider: true,
  max_booking_attempts: 2,
  cod_allowed: true,
};

export interface CandidateInput {
  courierKey: string;
  priority: number;
  serviceable: boolean;
  codSupported: boolean;
  maxWeightKg: number | null;
  quote: PricedQuote | null;
  reliabilityBp: number;
}

export interface ScoredCandidate extends CandidateInput {
  quote: PricedQuote;
  priceScore: number;
  etaScore: number;
  reliabilityScore: number;
  totalScore: number;
}

export interface SelectionResult {
  chosen: ScoredCandidate | null;
  ranked: ScoredCandidate[];
  rejected: { courierKey: string; reason: RejectReason }[];
  reason: SelectionReason;
  /** The chosen fee is above the merchant's approval threshold: a person must approve before booking. */
  requiresApproval: boolean;
  /** A person confirms the dispatch (auto dispatch is off, or approval is needed). */
  requiresConfirmation: boolean;
}
