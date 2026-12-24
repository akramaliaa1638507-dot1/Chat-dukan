import {
  checkPaymentTransition,
  isPaymentMethod,
  isPaymentStatus,
  screenshotChecks,
} from "@chatdukan/shared";
import type {
  PaymentActor,
  PaymentMethod,
  PaymentStatus,
  PaymentVerdict,
  ProofFlag,
  VerificationLevel,
} from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { AuditActor } from "../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import {
  PAYMENT_EXPIRY_MINUTES,
  PROOF_WINDOW_BEFORE_MINUTES,
  PROOF_WINDOW_SKEW_MINUTES,
  claimFromReading,
  normalizeReference,
  readStoredPayment,
} from "./proof.js";
import type { ProofClaim } from "./proof.js";
import type { PaymentRow, PaymentsRepo } from "./repo.js";
import {
  cancelPaymentSchema,
  openPaymentSchema,
  orderIdSchema,
  paymentIdSchema,
  proofClaimSchema,
  proofFromMediaSchema,
  reviewSchema,
} from "./schemas.js";

/**
 * Phase 105 (old name 36, part 3a): the PAYMENT SERVICE. No route yet (phase 106) and no migration. Each call is ONE transaction: a shop transaction of
 * the verified person for the merchant's calls (the database checks `payments.review` and the order rights again), a job transaction (actor `system`)
 * for the backend's own calls. The rules are the pure code of phase 103 (`checkPaymentTransition`, `screenshotChecks`); migration 46 repeats the move
 * table as a second line of defense but cannot see the FACTS, so this service is the only place that may establish them:
 *   - a customer's proof is recorded and checked here and moves a manual payment to `awaiting_review`; it NEVER confirms;
 *   - only the merchant (a person) confirms or rejects a proof, and a flagged proof needs the merchant to say so;
 *   - the AI never changes a payment: nothing in this file takes an AI actor;
 *   - cash on delivery and gateway links are not confirmed here: they need the delivery (phase 109 and later) and the provider (the gateway phase).
 */
export interface PaymentView {
  id: string;
  orderId: string;
  methodKey: PaymentMethod;
  providerKey: string | null;
  amountMinor: number;
  currency: string;
  status: PaymentStatus;
  verificationLevel: VerificationLevel;
  referenceClaimed: string | null;
  claimedAmountMinor: number | null;
  claimedPaidAt: string | null;
  proofFlags: string[];
  proofReceivedAt: string | null;
  hasProofPicture: boolean;
  statusReason: string | null;
  refundedMinor: number;
  confirmedAt: string | null;
  expiresAt: string | null;
  version: number;
  createdAt: string;
  /** The checkout link of a gateway payment (the merchant sends it to the customer). */
  paymentLinkUrl: string | null;
}
export type PaymentActorRef = { kind: "merchant"; userId: string } | { kind: "system" };
export interface ProofResult {
  payment: PaymentView;
  passed: boolean;
  flags: ProofFlag[];
}

export interface PaymentsService {
  /** Opens the one live payment of an accepted order, for its full total. A repeated key answers with the payment that exists. */
  open(
    by: PaymentActorRef,
    shopId: string,
    orderId: string,
    body: unknown,
    requestId?: string,
  ): Promise<{ payment: PaymentView; created: boolean }>;
  get(userId: string, shopId: string, paymentId: string): Promise<PaymentView>;
  listForOrder(userId: string, shopId: string, orderId: string): Promise<PaymentView[]>;
  /** System: the customer's proof, as fields. Runs the layered checks; moves `pending` to `awaiting_review`; never confirms. */
  recordProof(
    shopId: string,
    paymentId: string,
    body: unknown,
    requestId?: string,
  ): Promise<ProofResult>;
  /** System: the same, reading what the AI settled for a stored picture of this shop. The caller names only the picture. */
  recordProofFromMedia(
    shopId: string,
    paymentId: string,
    body: unknown,
    requestId?: string,
  ): Promise<ProofResult>;
  /** The merchant looks at a proof: confirm (`merchant_confirmed`) or reject (`failed`, a reason). */
  review(
    userId: string,
    shopId: string,
    paymentId: string,
    body: unknown,
    requestId?: string,
  ): Promise<PaymentView>;
  cancel(
    by: PaymentActorRef,
    shopId: string,
    paymentId: string,
    body: unknown,
    requestId?: string,
  ): Promise<PaymentView>;
  /** System: the order was cancelled. Payments that wait (pending, under review, authorized) are cancelled; money already confirmed is NOT touched (it needs a refund) and is written to the audit log. */
  cancelForOrder(
    shopId: string,
    orderId: string,
    reason: string,
    requestId?: string,
  ): Promise<{ cancelled: number; needsRefund: number }>;
  /** System (phase 119): the merchant settled the cash of a delivered cash on delivery order. Confirms the order's pending COD payment when the collected cash covers it; a shortage is NOT confirmed (it is written to the audit log for the merchant). Idempotent. */
  confirmCodForDelivery(
    shopId: string,
    orderId: string,
    input: { deliveryId: string; collectedMinor: number },
    requestId?: string,
  ): Promise<{
    confirmed: boolean;
    reason?: "no_cod_payment" | "already_confirmed" | "short_cash";
  }>;
  /** System: a customer's picture was read as a payment screenshot. It goes to the ONE manual payment of that customer that waits for a proof; with none or several nothing is guessed (the merchant sees the picture in the chat). */
  recordProofForPicture(
    shopId: string,
    input: { conversationId: string; mediaId: string },
    requestId?: string,
  ): Promise<{
    recorded: boolean;
    reason?:
      "no_waiting_payment" | "several_waiting_payments" | "not_readable" | "not_a_payment_picture";
  }>;
  /** System: fails the payments of one shop whose clock ran out (a link not paid, a proof nobody reviewed). Which shops to visit is the scheduler's job (later). */
  expireDue(shopId: string, limit?: number): Promise<{ expired: number }>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailablePaymentsService: PaymentsService = unavailable<PaymentsService>();

const notFound = (): HttpError => new HttpError(404, "payment_not_found", "Payment not found");
const conflict = (): HttpError =>
  new HttpError(409, "version_conflict", "The payment was changed by someone else; reload it");
const invalid = (issues: { path: PropertyKey[]; message: string }[]): HttpError =>
  new HttpError(
    422,
    "validation_error",
    "Validation failed",
    undefined,
    {},
    issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })),
  );

/** Refusals of the payments trigger and constraints (migration 46) as clear answers. Anything else goes to the error handler. */
export function mapPaymentDbError(err: unknown): unknown {
  const code =
    typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  switch (code) {
    case "42501":
    case "CD096":
    case "CD098":
      return new HttpError(403, "forbidden", "You may not change payments in this shop");
    case "CD091":
      return new HttpError(409, "payment_not_allowed", "A payment cannot be opened for this order");
    case "CD093":
      return new HttpError(409, "payment_frozen", "This part of the payment can no longer change");
    case "CD094":
    case "CD097":
      return new HttpError(409, "invalid_transition", "The payment cannot move to that state");
    case "CD095":
      return conflict();
    case "23505":
      return new HttpError(
        409,
        "payment_conflict",
        "This order already has a live payment, or the key was used before",
      );
    case "CD099":
      return new HttpError(409, "verification_level", "The proof level does not fit this move");
    case "CD100":
      return new HttpError(409, "refunds_not_available", "Refunds are not available yet");
    case "CD101":
      return new HttpError(409, "reason_required", "A failure or a cancellation needs a reason");
    case "23503":
    case "23514":
      return new HttpError(
        422,
        "validation_error",
        "The payment does not meet the rules of the database",
      );
    default:
      return err;
  }
}

export const toPaymentView = (p: PaymentRow): PaymentView => ({
  id: p.id,
  orderId: p.orderId,
  methodKey: p.methodKey,
  providerKey: p.providerKey,
  amountMinor: p.amountMinor,
  currency: p.currency,
  status: p.status,
  verificationLevel: p.verificationLevel,
  referenceClaimed: p.referenceClaimed,
  claimedAmountMinor: p.claimedAmountMinor,
  claimedPaidAt: p.claimedPaidAt,
  proofFlags: p.proofFlags,
  proofReceivedAt: p.proofReceivedAt,
  hasProofPicture: p.proofMediaId !== null,
  statusReason: p.statusReason,
  refundedMinor: p.refundedMinor,
  confirmedAt: p.confirmedAt,
  expiresAt: p.expiresAt,
  version: p.version,
  createdAt: p.createdAt,
  paymentLinkUrl: p.paymentLinkUrl,
});

/** An order that may be paid: it was accepted and is not finished. */
const PAYABLE_ORDER = ["accepted", "confirmed", "fulfilling"] as const;
const LIVE: readonly PaymentStatus[] = [
  "pending",
  "awaiting_review",
  "authorized",
  "confirmed",
  "partially_refunded",
];

export function createPaymentsService(deps: {
  tx: TxRunner;
  repo: PaymentsRepo;
  now?: () => Date;
}): PaymentsService {
  const { tx, repo } = deps;
  const now = deps.now ?? (() => new Date());

  const guard = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (err) {
      throw mapPaymentDbError(err);
    }
  };
  const inTx = <T>(
    by: PaymentActorRef,
    shopId: string,
    fn: (q: Queryable) => Promise<T>,
  ): Promise<T> =>
    guard(() =>
      by.kind === "merchant" ? tx.inShopTx(by.userId, shopId, fn) : tx.inJobTx(shopId, fn),
    );
  const auditActor = (by: PaymentActorRef): AuditActor =>
    by.kind === "merchant" ? { type: "user", id: by.userId } : { type: "system" };
  const actorOf = (by: PaymentActorRef): PaymentActor =>
    by.kind === "merchant" ? "merchant" : "system";

  const load = async (
    q: Queryable,
    shopId: string,
    rawId: string,
    version?: number,
  ): Promise<PaymentRow> => {
    const id = paymentIdSchema.safeParse(rawId);
    if (!id.success) throw notFound();
    const p = await repo.get(q, shopId, id.data, true);
    if (!p) throw notFound();
    if (!isPaymentStatus(p.status) || !isPaymentMethod(p.methodKey))
      throw new HttpError(409, "invalid_transition", "The payment is in an unknown state");
    if (version !== undefined && p.version !== version) throw conflict();
    return p;
  };

  /** The verdict of phase 103 as an answer. The payment code `invalid_transition` carries the moves that were possible. */
  const verdictOrThrow = (v: PaymentVerdict): Extract<PaymentVerdict, { ok: true }> => {
    if (v.ok) return v;
    const status = v.code === "reason_required" ? "reason_required" : "invalid_transition";
    throw new HttpError(
      409,
      status,
      "The payment cannot move to that state",
      `Allowed next states: ${v.allowed.join(", ") || "none"}`,
    );
  };

  const move = async (
    q: Queryable,
    shopId: string,
    p: PaymentRow,
    to: PaymentStatus,
    level: VerificationLevel,
    reason: string | null,
  ): Promise<PaymentRow> => {
    const updated = await repo.transition(q, shopId, p.id, {
      version: p.version,
      from: p.status,
      to,
      level,
      reason,
    });
    if (!updated) throw conflict();
    return updated;
  };

  const check = async (
    q: Queryable,
    shopId: string,
    p: PaymentRow,
    claim: ProofClaim,
    input: { expectedVersion?: number | undefined; proofMediaId: string | null },
    by: PaymentActorRef,
    requestId?: string,
  ): Promise<ProofResult> => {
    if (p.methodKey !== "manual_wallet")
      throw new HttpError(409, "not_manual_payment", "Only a manual wallet payment takes a proof");
    if (p.status !== "pending" && p.status !== "awaiting_review") {
      throw new HttpError(
        409,
        "invalid_transition",
        "The payment cannot take a proof in this state",
        `Allowed next states: ${verdictAllowed(p)}`,
      );
    }
    const reference = normalizeReference(claim.transactionId);
    const seen = reference === null ? false : await repo.referenceSeen(q, shopId, reference, p.id);
    const at = now();
    const result = screenshotChecks({
      expectedAmountMinor: p.amountMinor,
      currency: p.currency,
      claimedAmountMinor: claim.claimedAmountMinor,
      claimedCurrency: claim.claimedCurrency,
      transactionId: reference,
      transactionIdSeenInShop: seen,
      paidAt: claim.paidAt,
      windowStart: new Date(Date.parse(p.createdAt) - PROOF_WINDOW_BEFORE_MINUTES * 60_000),
      windowEnd: new Date(at.getTime() + PROOF_WINDOW_SKEW_MINUTES * 60_000),
      senderMatches: claim.senderMatches,
      extractionConfidence: claim.extractionConfidence,
    });
    let level: VerificationLevel = result.passed ? "screenshot_checked" : "none";
    let to: PaymentStatus = "awaiting_review";
    if (p.status === "pending") {
      // The move of phase 103 decides the level; a failed check does not reject and does not confirm.
      const v = verdictOrThrow(
        checkPaymentTransition({
          from: "pending",
          to,
          actor: "system",
          method: p.methodKey,
          facts: { proofChecksPassed: result.passed },
        }),
      );
      level = v.verification === "unchanged" ? "none" : v.verification;
    } else {
      to = "awaiting_review";
    }
    const updated = await repo.recordProof(q, shopId, p.id, {
      version: p.version,
      fromStatus: p.status,
      toStatus: to,
      level,
      reference,
      claimedAmountMinor: claim.claimedAmountMinor,
      claimedPaidAt: claim.paidAt,
      proofMediaId: input.proofMediaId,
      flags: result.flags,
      now: at,
    });
    if (!updated) throw conflict();
    await writeAudit(q, {
      shopId,
      actor: auditActor(by),
      action: "payment.proof_recorded",
      entityType: "payment",
      entityId: p.id,
      before: { status: p.status, version: p.version },
      after: {
        status: updated.status,
        level: updated.verificationLevel,
        passed: result.passed,
        flags: result.flags,
        version: updated.version,
      },
      ...(requestId ? { requestId } : {}),
    });
    return { payment: toPaymentView(updated), passed: result.passed, flags: result.flags };
  };
  const verdictAllowed = (p: PaymentRow): string =>
    p.status === "pending" ? "awaiting_review" : "none";

  const base: Omit<
    PaymentsService,
    "cancelForOrder" | "confirmCodForDelivery" | "recordProofForPicture"
  > = {
    open: (by, shopId, orderId, body, requestId) =>
      inTx(by, shopId, async (q) => {
        const oid = orderIdSchema.safeParse(orderId);
        if (!oid.success) throw new HttpError(404, "order_not_found", "Order not found");
        const b = openPaymentSchema.safeParse(body);
        if (!b.success) throw invalid(b.error.issues);
        const input = b.data;

        const existing = await repo.findByKey(q, shopId, input.idempotencyKey);
        if (existing) {
          if (existing.orderId !== oid.data || existing.methodKey !== input.methodKey)
            throw new HttpError(
              409,
              "idempotency_conflict",
              "This key was already used for a different payment",
            );
          return { payment: toPaymentView(existing), created: false };
        }
        const order = await repo.order(q, shopId, oid.data);
        if (!order) throw new HttpError(404, "order_not_found", "Order not found");
        if (!(PAYABLE_ORDER as readonly string[]).includes(order.status))
          throw new HttpError(409, "order_not_payable", "Only an accepted order can be paid");
        if (
          (await repo.listByOrder(q, shopId, order.id)).some((x) =>
            (LIVE as readonly string[]).includes(x.status),
          )
        ) {
          throw new HttpError(409, "payment_exists", "This order already has a live payment");
        }
        if (order.totalMinor <= 0)
          throw new HttpError(409, "nothing_to_pay", "This order has nothing to pay");
        // The backend opens a payment (the table says the system), also when a member's own request leads to it; the database checks the member's rights.
        verdictOrThrow(
          checkPaymentTransition({
            from: null,
            to: "pending",
            actor: "system",
            method: input.methodKey,
          }),
        );
        const minutes = PAYMENT_EXPIRY_MINUTES[input.methodKey];
        const payment = await repo.insert(q, shopId, {
          orderId: order.id,
          methodKey: input.methodKey,
          providerKey: input.providerKey,
          integrationAccountId: input.integrationAccountId,
          amountMinor: order.totalMinor,
          currency: order.currency,
          expiresAt: minutes === null ? null : new Date(now().getTime() + minutes * 60_000),
          idempotencyKey: input.idempotencyKey,
        });
        await writeAudit(q, {
          shopId,
          actor: auditActor(by),
          action: "payment.open",
          entityType: "payment",
          entityId: payment.id,
          before: null,
          after: {
            order_id: order.id,
            method: payment.methodKey,
            amount_minor: payment.amountMinor,
            currency: payment.currency,
          },
          ...(requestId ? { requestId } : {}),
        });
        return { payment: toPaymentView(payment), created: true };
      }),

    get: (userId, shopId, paymentId) =>
      guard(() =>
        tx.inShopTx(userId, shopId, async (q) => {
          const id = paymentIdSchema.safeParse(paymentId);
          if (!id.success) throw notFound();
          const p = await repo.get(q, shopId, id.data, false);
          if (!p) throw notFound();
          return toPaymentView(p);
        }),
      ),

    listForOrder: (userId, shopId, orderId) =>
      guard(() =>
        tx.inShopTx(userId, shopId, async (q) => {
          const id = orderIdSchema.safeParse(orderId);
          if (!id.success) throw new HttpError(404, "order_not_found", "Order not found");
          return (await repo.listByOrder(q, shopId, id.data)).map(toPaymentView);
        }),
      ),

    recordProof: (shopId, paymentId, body, requestId) => {
      const b = proofClaimSchema.safeParse(body);
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      const by: PaymentActorRef = { kind: "system" };
      return inTx(by, shopId, async (q) => {
        const p = await load(q, shopId, paymentId, b.data.expectedVersion);
        const claim: ProofClaim = {
          claimedAmountMinor: b.data.claimedAmountMinor,
          claimedCurrency: b.data.claimedCurrency,
          transactionId: b.data.transactionId,
          paidAt: b.data.paidAt === null ? null : new Date(b.data.paidAt),
          senderMatches: b.data.senderMatches,
          extractionConfidence: b.data.extractionConfidence,
        };
        return check(
          q,
          shopId,
          p,
          claim,
          { expectedVersion: b.data.expectedVersion, proofMediaId: b.data.proofMediaId },
          by,
          requestId,
        );
      });
    },

    recordProofFromMedia: (shopId, paymentId, body, requestId) => {
      const b = proofFromMediaSchema.safeParse(body);
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      const by: PaymentActorRef = { kind: "system" };
      return inTx(by, shopId, async (q) => {
        const p = await load(q, shopId, paymentId, b.data.expectedVersion);
        const raw = await repo.mediaAnalysis(q, shopId, b.data.mediaId);
        const analysis = raw === null ? null : readStoredPayment(raw);
        if (analysis === null)
          throw new HttpError(
            422,
            "proof_not_readable",
            "This picture has no stored reading; the merchant must look at it",
          );
        const zone = (await repo.shopTimezone(q, shopId)) ?? "UTC";
        const claim = claimFromReading(analysis, zone);
        if (claim === null)
          throw new HttpError(
            422,
            "not_a_payment_picture",
            "This picture was not read as a payment screenshot",
          );
        return check(
          q,
          shopId,
          p,
          claim,
          { expectedVersion: b.data.expectedVersion, proofMediaId: b.data.mediaId },
          by,
          requestId,
        );
      });
    },

    review: (userId, shopId, paymentId, body, requestId) => {
      const b = reviewSchema.safeParse(body);
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      const by: PaymentActorRef = { kind: "merchant", userId };
      return inTx(by, shopId, async (q) => {
        const p = await load(q, shopId, paymentId, b.data.expectedVersion);
        if (b.data.decision === "confirm") {
          // A flagged proof is the merchant's call, but never by accident.
          if (p.proofFlags.length > 0 && !b.data.acknowledgeFlags) {
            throw new HttpError(
              409,
              "flags_not_acknowledged",
              "This proof has warnings; confirm again and say you saw them",
              `Warnings: ${p.proofFlags.join(", ")}`,
            );
          }
          const v = verdictOrThrow(
            checkPaymentTransition({
              from: p.status,
              to: "confirmed",
              actor: "merchant",
              method: p.methodKey,
            }),
          );
          if (v.verification === "unchanged")
            throw new HttpError(409, "invalid_transition", "The payment cannot move to that state");
          const updated = await move(q, shopId, p, "confirmed", v.verification, null);
          await writeAudit(q, {
            shopId,
            actor: auditActor(by),
            action: "payment.confirm",
            entityType: "payment",
            entityId: p.id,
            before: { status: p.status, version: p.version },
            after: {
              status: "confirmed",
              level: updated.verificationLevel,
              flags: p.proofFlags,
              flags_acknowledged: b.data.acknowledgeFlags,
              version: updated.version,
            },
            ...(requestId ? { requestId } : {}),
          });
          return toPaymentView(updated);
        }
        verdictOrThrow(
          checkPaymentTransition({
            from: p.status,
            to: "failed",
            actor: "merchant",
            method: p.methodKey,
            reason: b.data.reason,
          }),
        );
        const updated = await move(q, shopId, p, "failed", p.verificationLevel, b.data.reason);
        await writeAudit(q, {
          shopId,
          actor: auditActor(by),
          action: "payment.reject",
          entityType: "payment",
          entityId: p.id,
          before: { status: p.status, version: p.version },
          after: { status: "failed", version: updated.version },
          ...(requestId ? { requestId } : {}),
        });
        return toPaymentView(updated);
      });
    },

    cancel: (by, shopId, paymentId, body, requestId) => {
      const b = cancelPaymentSchema.safeParse(body);
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      return inTx(by, shopId, async (q) => {
        const p = await load(q, shopId, paymentId, b.data.expectedVersion);
        verdictOrThrow(
          checkPaymentTransition({
            from: p.status,
            to: "cancelled",
            actor: actorOf(by),
            method: p.methodKey,
            reason: b.data.reason,
          }),
        );
        const updated = await move(q, shopId, p, "cancelled", p.verificationLevel, b.data.reason);
        await writeAudit(q, {
          shopId,
          actor: auditActor(by),
          action: "payment.cancel",
          entityType: "payment",
          entityId: p.id,
          before: { status: p.status, version: p.version },
          after: { status: "cancelled", version: updated.version },
          ...(requestId ? { requestId } : {}),
        });
        return toPaymentView(updated);
      });
    },

    expireDue: (shopId, limit = 50) =>
      inTx({ kind: "system" }, shopId, async (q) => {
        const due = await repo.dueForExpiry(q, shopId, now(), Math.max(1, Math.min(limit, 200)));
        let expired = 0;
        for (const p of due) {
          // Only the moves the table gives to the system: a link or a proof that ran out. Anything else is left alone.
          const v = checkPaymentTransition({
            from: p.status,
            to: "failed",
            actor: "system",
            method: p.methodKey,
            reason: "expired",
          });
          if (!v.ok) continue;
          const updated = await repo.transition(q, shopId, p.id, {
            version: p.version,
            from: p.status,
            to: "failed",
            level: p.verificationLevel,
            reason: "expired",
          });
          if (!updated) continue;
          await writeAudit(q, {
            shopId,
            actor: { type: "system" },
            action: "payment.expire",
            entityType: "payment",
            entityId: p.id,
            before: { status: p.status, version: p.version },
            after: { status: "failed", reason: "expired", version: updated.version },
          });
          expired += 1;
        }
        return { expired };
      }),
  };

  return {
    ...base,

    cancelForOrder: (shopId, orderId, reason, requestId) =>
      inTx({ kind: "system" }, shopId, async (q) => {
        const oid = orderIdSchema.safeParse(orderId);
        if (!oid.success) throw new HttpError(404, "order_not_found", "Order not found");
        let cancelled = 0;
        let needsRefund = 0;
        for (const listed of await repo.listByOrder(q, shopId, oid.data)) {
          const p = await repo.get(q, shopId, listed.id, true);
          if (!p) continue;
          if (p.status === "confirmed" || p.status === "partially_refunded") {
            // The customer already paid: cancelling the order does not give the money back. A person must refund it (the refund phase).
            await writeAudit(q, {
              shopId,
              actor: { type: "system" },
              action: "payment.paid_order_cancelled",
              entityType: "payment",
              entityId: p.id,
              before: { status: p.status, version: p.version },
              after: { order_id: oid.data },
              ...(requestId ? { requestId } : {}),
            });
            needsRefund += 1;
            continue;
          }
          if (p.status !== "pending" && p.status !== "awaiting_review" && p.status !== "authorized")
            continue;
          const v = checkPaymentTransition({
            from: p.status,
            to: "cancelled",
            actor: "system",
            method: p.methodKey,
            reason,
          });
          if (!v.ok) continue;
          const updated = await repo.transition(q, shopId, p.id, {
            version: p.version,
            from: p.status,
            to: "cancelled",
            level: p.verificationLevel,
            reason,
          });
          if (!updated) throw conflict();
          await writeAudit(q, {
            shopId,
            actor: { type: "system" },
            action: "payment.cancel",
            entityType: "payment",
            entityId: p.id,
            before: { status: p.status, version: p.version },
            after: { status: "cancelled", reason, version: updated.version },
            ...(requestId ? { requestId } : {}),
          });
          cancelled += 1;
        }
        return { cancelled, needsRefund };
      }),

    confirmCodForDelivery: (shopId, orderId, input, requestId) =>
      inTx({ kind: "system" }, shopId, async (q) => {
        const oid = orderIdSchema.safeParse(orderId);
        if (!oid.success) throw new HttpError(404, "order_not_found", "Order not found");
        const cod = (await repo.listByOrder(q, shopId, oid.data)).filter(
          (x) => x.methodKey === "cod",
        );
        if (
          cod.some(
            (x) =>
              x.status === "confirmed" ||
              x.status === "partially_refunded" ||
              x.status === "refunded",
          )
        )
          return { confirmed: false, reason: "already_confirmed" as const };
        const listed = cod.find((x) => x.status === "pending");
        if (!listed) return { confirmed: false, reason: "no_cod_payment" as const };
        const p = await repo.get(q, shopId, listed.id, true);
        if (!p || p.status !== "pending")
          return { confirmed: false, reason: "no_cod_payment" as const };
        if (input.collectedMinor < p.amountMinor) {
          await writeAudit(q, {
            shopId,
            actor: { type: "system" },
            action: "payment.cod_short",
            entityType: "payment",
            entityId: p.id,
            before: { status: p.status, version: p.version },
            after: {
              delivery_id: input.deliveryId,
              due_minor: p.amountMinor,
              collected_minor: input.collectedMinor,
            },
            ...(requestId ? { requestId } : {}),
          });
          return { confirmed: false, reason: "short_cash" as const };
        }
        // The facts come from the delivery service: its settlement event is written only for a delivered delivery with the cash recorded.
        const v = verdictOrThrow(
          checkPaymentTransition({
            from: p.status,
            to: "confirmed",
            actor: "system",
            method: "cod",
            facts: { delivered: true, cashRecorded: true },
          }),
        );
        if (v.verification === "unchanged")
          throw new HttpError(409, "invalid_transition", "The payment cannot move to that state");
        const updated = await move(q, shopId, p, "confirmed", v.verification, null);
        await writeAudit(q, {
          shopId,
          actor: { type: "system" },
          action: "payment.confirm_cod",
          entityType: "payment",
          entityId: p.id,
          before: { status: p.status, version: p.version },
          after: {
            status: "confirmed",
            level: updated.verificationLevel,
            delivery_id: input.deliveryId,
            collected_minor: input.collectedMinor,
            over_minor: input.collectedMinor - p.amountMinor,
            version: updated.version,
          },
          ...(requestId ? { requestId } : {}),
        });
        return { confirmed: true };
      }),

    recordProofForPicture: async (shopId, input, requestId) => {
      const waiting = await inTx({ kind: "system" }, shopId, (q) =>
        repo.awaitingProofForConversation(q, shopId, input.conversationId),
      );
      if (waiting.length === 0) return { recorded: false, reason: "no_waiting_payment" };
      if (waiting.length > 1) return { recorded: false, reason: "several_waiting_payments" };
      try {
        await base.recordProofFromMedia(
          shopId,
          (waiting[0] as PaymentRow).id,
          { mediaId: input.mediaId },
          requestId,
        );
        return { recorded: true };
      } catch (err) {
        if (err instanceof HttpError && err.code === "proof_not_readable")
          return { recorded: false, reason: "not_readable" };
        if (err instanceof HttpError && err.code === "not_a_payment_picture")
          return { recorded: false, reason: "not_a_payment_picture" };
        throw err;
      }
    },
  };
}
