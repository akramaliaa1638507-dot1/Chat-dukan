/**
 * Phase 103: the LAYERED CHECKS of a manual payment proof (a screenshot or a reference of EasyPaisa, a bank transfer, ...) and the refund arithmetic.
 * Pure. The facts come from the backend: the AI only EXTRACTS the claimed fields from the picture (phase 32); everything compared here is looked up by the
 * backend (the expected amount, whether the transaction id was seen before in this shop, the time window). A passed check is NOT a confirmation: it only
 * lets the proof reach the merchant with `screenshot_checked`. A failed check still reaches the merchant, flagged, with level `none`; nothing is rejected
 * or confirmed by the checks themselves.
 */
/** The flags the checks can raise. The database check on `payments.proof_flags` (phase 104) lists the same words; a guard test compares them. */
export const PROOF_FLAGS = [
  "amount_missing",
  "amount_mismatch",
  "currency_mismatch",
  "transaction_id_missing",
  "duplicate_transaction_id",
  "time_missing",
  "outside_time_window",
  "sender_mismatch",
  "low_confidence",
] as const;
export type ProofFlag = (typeof PROOF_FLAGS)[number];

export interface ProofFacts {
  expectedAmountMinor: number;
  currency: string;
  /** Extracted from the picture or the message. `null` when it could not be read. */
  claimedAmountMinor: number | null;
  claimedCurrency: string | null;
  transactionId: string | null;
  /** The backend looked this id up across the WHOLE shop (not only this order), this payment excluded. */
  transactionIdSeenInShop: boolean;
  paidAt: Date | null;
  windowStart: Date;
  windowEnd: Date;
  /** The sender is known (a saved wallet number of the customer) and the extracted sender matches it; `null` when the sender is not known or not readable. */
  senderMatches: boolean | null;
  extractionConfidence: "high" | "medium" | "low";
}

export interface ProofResult {
  passed: boolean;
  flags: ProofFlag[];
}

export function screenshotChecks(f: ProofFacts): ProofResult {
  const flags: ProofFlag[] = [];
  if (f.claimedAmountMinor === null) flags.push("amount_missing");
  else if (
    !Number.isSafeInteger(f.claimedAmountMinor) ||
    f.claimedAmountMinor !== f.expectedAmountMinor
  )
    flags.push("amount_mismatch");
  if (f.claimedCurrency !== null && f.claimedCurrency !== f.currency)
    flags.push("currency_mismatch");
  if (f.transactionId === null || f.transactionId.trim().length === 0)
    flags.push("transaction_id_missing");
  else if (f.transactionIdSeenInShop) flags.push("duplicate_transaction_id");
  if (f.paidAt === null || Number.isNaN(f.paidAt.getTime())) flags.push("time_missing");
  else if (
    f.paidAt.getTime() < f.windowStart.getTime() ||
    f.paidAt.getTime() > f.windowEnd.getTime()
  )
    flags.push("outside_time_window");
  if (f.senderMatches === false) flags.push("sender_mismatch");
  if (f.extractionConfidence === "low") flags.push("low_confidence");
  return { passed: flags.length === 0, flags };
}

export type RefundOutcome =
  | { ok: true; status: "partially_refunded" | "refunded"; totalRefundedMinor: number }
  | { ok: false; code: "bad_amount" | "exceeds_payment" };

/** The payment status after a refund of `refundMinor`, given what was refunded before. The sum of refunds never exceeds the payment. */
export function refundOutcome(
  paymentMinor: number,
  alreadyRefundedMinor: number,
  refundMinor: number,
): RefundOutcome {
  const safe = (n: number) => Number.isSafeInteger(n) && n >= 0;
  if (
    !safe(paymentMinor) ||
    !safe(alreadyRefundedMinor) ||
    !safe(refundMinor) ||
    refundMinor === 0 ||
    alreadyRefundedMinor > paymentMinor
  )
    return { ok: false, code: "bad_amount" };
  const total = alreadyRefundedMinor + refundMinor;
  if (!Number.isSafeInteger(total) || total > paymentMinor)
    return { ok: false, code: "exceeds_payment" };
  return {
    ok: true,
    status: total === paymentMinor ? "refunded" : "partially_refunded",
    totalRefundedMinor: total,
  };
}
