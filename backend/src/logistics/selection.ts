import type {
  CandidateInput,
  DeliveryRequest,
  PolicyRow,
  RejectReason,
  ScoredCandidate,
  SelectionReason,
  SelectionResult,
} from "./types.js";

/** Observations needed before real history counts as much as the starting trust. */
export const RELIABILITY_PRIOR_WEIGHT = 10;

/**
 * Starting trust blended with real history: with no history the starting value is used, with 10 or more deliveries the
 * observed on-time rate is used. In between they are mixed in proportion.
 */
export function blendReliability(
  defaultBp: number,
  observedBp: number | null,
  samples: number,
): number {
  if (observedBp === null || samples <= 0) return defaultBp;
  const n = Math.min(samples, RELIABILITY_PRIOR_WEIGHT);
  return Math.round(
    (defaultBp * (RELIABILITY_PRIOR_WEIGHT - n) + observedBp * n) / RELIABILITY_PRIOR_WEIGHT,
  );
}

export interface FeeCheck {
  allowed: boolean;
  reason?: RejectReason;
}

/** Hard limits of the merchant policy. Pure: the caller supplies what was spent today. */
export function checkFeeLimits(
  feeMinor: number,
  orderValueMinor: number,
  policy: PolicyRow,
  spentTodayMinor: number,
): FeeCheck {
  if (policy.max_delivery_fee_minor !== null && feeMinor > policy.max_delivery_fee_minor)
    return { allowed: false, reason: "fee_over_limit" };
  if (
    policy.max_fee_bp_of_order !== null &&
    feeMinor * 10_000 > orderValueMinor * policy.max_fee_bp_of_order
  ) {
    return { allowed: false, reason: "fee_over_order_share" };
  }
  if (
    policy.daily_spend_limit_minor !== null &&
    spentTodayMinor + feeMinor > policy.daily_spend_limit_minor
  ) {
    return { allowed: false, reason: "daily_limit_reached" };
  }
  return { allowed: true };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export interface SelectOptions {
  spentTodayMinor: number;
  /** After a failed booking: providers already tried are skipped and the reason becomes alternative_after_failure. */
  exclude?: readonly string[];
  afterFailure?: boolean;
}

/**
 * Deterministic provider choice (owner rule: no AI for routine decisions). Steps: reject what cannot serve the request or
 * breaks a hard limit; score the rest (price, ETA, reliability, each 0 to 100, weighted by the merchant); the preferred
 * courier wins if it is eligible; ties go to the lower priority number, then the lower fee, then the key.
 * The same inputs always give the same answer.
 */
export function selectProvider(
  candidates: readonly CandidateInput[],
  req: DeliveryRequest,
  policy: PolicyRow,
  options: SelectOptions,
): SelectionResult {
  const rejected: { courierKey: string; reason: RejectReason }[] = [];
  const eligible: (CandidateInput & { quote: NonNullable<CandidateInput["quote"]> })[] = [];

  for (const c of candidates) {
    const reject = (reason: RejectReason) => rejected.push({ courierKey: c.courierKey, reason });
    if (options.exclude?.includes(c.courierKey)) reject("excluded");
    else if (!c.serviceable) reject("not_serviceable");
    else if (c.maxWeightKg !== null && req.weightKg > c.maxWeightKg) reject("too_heavy");
    else if (req.codAmountMinor > 0 && !policy.cod_allowed) reject("cod_not_allowed");
    else if (req.codAmountMinor > 0 && !c.codSupported) reject("cod_not_supported");
    else if (c.quote === null) reject("no_price");
    else {
      const limit = checkFeeLimits(
        c.quote.feeMinor,
        req.orderValueMinor,
        policy,
        options.spentTodayMinor,
      );
      if (!limit.allowed) reject(limit.reason as RejectReason);
      else eligible.push({ ...c, quote: c.quote });
    }
  }

  const minFee = Math.min(...eligible.map((c) => c.quote.feeMinor));
  const minEta = Math.min(...eligible.map((c) => c.quote.etaMaxMinutes));
  const ranked: ScoredCandidate[] = eligible
    .map((c) => {
      const priceScore = c.quote.feeMinor === 0 ? 100 : (100 * minFee) / c.quote.feeMinor;
      const etaScore = (100 * minEta) / c.quote.etaMaxMinutes;
      const reliabilityScore = c.reliabilityBp / 100;
      const totalScore =
        (policy.weight_price * priceScore +
          policy.weight_eta * etaScore +
          policy.weight_reliability * reliabilityScore) /
        100;
      return {
        ...c,
        priceScore: round2(priceScore),
        etaScore: round2(etaScore),
        reliabilityScore: round2(reliabilityScore),
        totalScore: round2(totalScore),
      };
    })
    .sort(
      (a, b) =>
        b.totalScore - a.totalScore ||
        a.priority - b.priority ||
        a.quote.feeMinor - b.quote.feeMinor ||
        a.courierKey.localeCompare(b.courierKey),
    );

  const preferred = policy.preferred_courier_key
    ? ranked.find((c) => c.courierKey === policy.preferred_courier_key)
    : undefined;
  const chosen = preferred ?? ranked[0] ?? null;

  let reason: SelectionReason;
  if (chosen === null) {
    const onlyUnserviceable =
      rejected.length > 0 && rejected.every((r) => r.reason === "not_serviceable");
    reason = candidates.length === 0 || onlyUnserviceable ? "none_serviceable" : "policy_blocked";
  } else if (options.afterFailure) reason = "alternative_after_failure";
  else if (preferred) reason = "preferred_courier";
  else if (ranked.length === 1) reason = "only_option";
  else reason = "best_score";

  const requiresApproval =
    chosen !== null &&
    policy.approval_above_fee_minor !== null &&
    chosen.quote.feeMinor > policy.approval_above_fee_minor;
  return {
    chosen,
    ranked,
    rejected,
    reason,
    requiresApproval,
    requiresConfirmation: chosen !== null && (requiresApproval || !policy.auto_dispatch),
  };
}
