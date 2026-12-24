import {
  REFUND_STATUSES,
  aiRefundRequestAllowed,
  checkRefundAmount,
  checkRefundTransition,
  isPaymentMethod,
  isPaymentStatus,
  refundModeFor,
} from "@chatdukan/shared";
import type {
  RefundActor,
  RefundMode,
  RefundReason,
  RefundRequester,
  RefundStatus,
  RefundVerdict,
} from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { AuditActor } from "../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import type { PaymentFacts, RefundRow, RefundsRepo } from "./repo.js";
import {
  approveRefundSchema,
  completeRefundSchema,
  failRefundSchema,
  openRefundSchema,
  orderIdSchema,
  paymentIdSchema,
  refundIdSchema,
  rejectRefundSchema,
} from "./schemas.js";

/**
 * Phase 112 (old name 38, part 3): the REFUND SERVICE. No route yet (phase 114), no migration. Each call is ONE transaction: a shop transaction of the verified
 * person for the merchant's calls, a job transaction (actor `system`) for the backend's, an agent transaction (actor `ai`) for the AI. The rules are the pure
 * code of phase 110 (`checkRefundTransition`, `checkRefundAmount`); migration 47 repeats them as a second line of defense, including the sum rule with the
 * payment row locked. What only this service can establish: the facts of the guards (the amount fits NOW, with the payment locked; the merchant states that
 * the money went back; the AI's daily limit). The rules that matter most:
 *   - the AI may OPEN a request (`open`) and nothing else: `approve`, `reject`, `complete` and `fail` take no AI actor (a guard test reads this file);
 *   - ChatDukan never moves money: a manual refund is completed only when the merchant says the money went back outside ChatDukan;
 *   - a completed refund moves the payment (partly refunded, refunded) through the database trigger of migration 47, not through this code;
 *   - a provider refund (`gateway` mode) exists only when a provider adapter can refund; none does yet, so every refund opened here is `manual`.
 */
export interface RefundView {
  id: string;
  paymentId: string;
  orderId: string;
  returnId: string | null;
  amountMinor: number;
  currency: string;
  status: RefundStatus;
  mode: RefundMode;
  reasonCode: RefundReason;
  requestedBy: RefundRequester;
  decidedAt: string | null;
  statusReason: string | null;
  completedAt: string | null;
  version: number;
  createdAt: string;
}
export type RefundActorRef =
  | { kind: "merchant"; userId: string }
  | { kind: "system" }
  | { kind: "ai"; agentId: string; runId: string };
export type RefundDecider = { kind: "merchant"; userId: string } | { kind: "system" };
export interface CompletedRefund {
  refund: RefundView;
  payment: { status: string; refundedMinor: number };
}

export interface RefundsService {
  /** Opens a request for a paid payment. The merchant, the system and the AI may each open one, in their own name. A repeated key answers with the request that exists. */
  open(
    by: RefundActorRef,
    shopId: string,
    paymentId: string,
    body: unknown,
    requestId?: string,
  ): Promise<{ refund: RefundView; created: boolean }>;
  /** The same as `open`, on the transaction `q` of the caller (phase 130: the AI tool `refund.request_create` writes through the one transaction of its call). Opens none of its own and maps no database error. */
  openIn(
    q: Queryable,
    by: RefundActorRef,
    shopId: string,
    paymentId: string,
    body: unknown,
    requestId?: string,
  ): Promise<{ refund: RefundView; created: boolean }>;
  get(userId: string, shopId: string, refundId: string): Promise<RefundView>;
  listForPayment(userId: string, shopId: string, paymentId: string): Promise<RefundView[]>;
  listForOrder(userId: string, shopId: string, orderId: string): Promise<RefundView[]>;
  /** The refunds of the shop in the given statuses, newest first (the screen of requests waiting for a decision). At most 50. */
  listByStatus(
    userId: string,
    shopId: string,
    statuses: readonly string[],
    limit?: number,
  ): Promise<RefundView[]>;
  /** A merchant approves. The amount is checked again with the payment locked. */
  approve(
    userId: string,
    shopId: string,
    refundId: string,
    body: unknown,
    requestId?: string,
  ): Promise<RefundView>;
  reject(
    userId: string,
    shopId: string,
    refundId: string,
    body: unknown,
    requestId?: string,
  ): Promise<RefundView>;
  /** A merchant records that the money went back outside ChatDukan. The payment moves in the database. */
  complete(
    userId: string,
    shopId: string,
    refundId: string,
    body: unknown,
    requestId?: string,
  ): Promise<CompletedRefund>;
  /** An approved refund that could not be made (a reason is required). */
  fail(
    by: RefundDecider,
    shopId: string,
    refundId: string,
    body: unknown,
    requestId?: string,
  ): Promise<RefundView>;
  /**
   * System: an order was cancelled after it was paid. For every paid payment of the order a refund REQUEST for what is left is opened (reason
   * `order_cancelled_after_payment`), for the merchant to approve or reject. Nothing is approved and no money moves. Repeating it opens nothing twice.
   */
  openForCancelledOrder(shopId: string, orderId: string): Promise<{ opened: number }>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailableRefundsService: RefundsService = unavailable<RefundsService>();

const notFound = (): HttpError => new HttpError(404, "refund_not_found", "Refund not found");
const conflict = (): HttpError =>
  new HttpError(409, "version_conflict", "The refund was changed by someone else; reload it");
const invalid = (issues: { path: PropertyKey[]; message: string }[]): HttpError =>
  new HttpError(
    422,
    "validation_error",
    "Validation failed",
    undefined,
    {},
    issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })),
  );

/** Refusals of the refund trigger and constraints (migration 47) as clear answers. Anything else goes to the error handler. */
export function mapRefundDbError(err: unknown): unknown {
  const code =
    typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  switch (code) {
    case "42501":
    case "CD107":
    case "CD109":
      return new HttpError(403, "forbidden", "You may not change refunds in this shop");
    case "CD102":
      return new HttpError(409, "refund_not_allowed", "A refund cannot be opened for this payment");
    case "CD104":
      return new HttpError(409, "refund_frozen", "This part of the refund can no longer change");
    case "CD105":
    case "CD108":
      return new HttpError(409, "invalid_transition", "The refund cannot move to that state");
    case "CD106":
      return conflict();
    case "CD110":
      return new HttpError(
        409,
        "exceeds_payment",
        "The refunds would be more than the payment, or the payment is not paid",
      );
    case "CD111":
      return new HttpError(409, "reason_required", "A rejection or a failure needs a reason");
    case "CD100":
      return new HttpError(
        409,
        "payment_locked",
        "The payment can change for a refund only through the refund",
      );
    case "23505":
      return new HttpError(409, "refund_conflict", "This refund key was used before");
    case "23503":
    case "23514":
      return new HttpError(
        422,
        "validation_error",
        "The refund does not meet the rules of the database",
      );
    default:
      return err;
  }
}

export const toRefundView = (r: RefundRow): RefundView => ({
  id: r.id,
  paymentId: r.paymentId,
  orderId: r.orderId,
  returnId: r.returnId,
  amountMinor: r.amountMinor,
  currency: r.currency,
  status: r.status,
  mode: r.mode,
  reasonCode: r.reasonCode,
  requestedBy: r.requestedByType,
  decidedAt: r.decidedAt,
  statusReason: r.statusReason,
  completedAt: r.completedAt,
  version: r.version,
  createdAt: r.createdAt,
});

const DAY_MS = 86_400_000;

export function createRefundsService(deps: {
  tx: TxRunner;
  repo: RefundsRepo;
  now?: () => Date;
  /** Can the provider of this link payment refund by itself? No adapter can yet, so the default is no and every refund is manual. */
  providerCanRefund?: (providerKey: string | null) => boolean;
}): RefundsService {
  const { tx, repo } = deps;
  const now = deps.now ?? (() => new Date());
  const providerCanRefund = deps.providerCanRefund ?? (() => false);

  const guard = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (err) {
      throw mapRefundDbError(err);
    }
  };
  const inTx = <T>(
    by: RefundActorRef,
    shopId: string,
    fn: (q: Queryable) => Promise<T>,
  ): Promise<T> =>
    guard(() =>
      by.kind === "merchant"
        ? tx.inShopTx(by.userId, shopId, fn)
        : by.kind === "system"
          ? tx.inJobTx(shopId, fn)
          : tx.inAgentTx(shopId, fn),
    );
  const auditActor = (by: RefundActorRef): AuditActor =>
    by.kind === "merchant"
      ? { type: "user", id: by.userId }
      : by.kind === "system"
        ? { type: "system" }
        : { type: "ai", id: by.agentId, agentRunId: by.runId };
  const actorOf = (by: RefundActorRef): RefundActor => by.kind;

  const load = async (
    q: Queryable,
    shopId: string,
    rawId: string,
    version?: number,
  ): Promise<RefundRow> => {
    const id = refundIdSchema.safeParse(rawId);
    if (!id.success) throw notFound();
    const r = await repo.get(q, shopId, id.data, true);
    if (!r) throw notFound();
    if (version !== undefined && r.version !== version) throw conflict();
    return r;
  };
  const loadPayment = async (
    q: Queryable,
    shopId: string,
    paymentId: string,
    lock: boolean,
  ): Promise<PaymentFacts> => {
    const p = await repo.payment(q, shopId, paymentId, lock);
    if (!p) throw new HttpError(404, "payment_not_found", "Payment not found");
    if (!isPaymentStatus(p.status) || !isPaymentMethod(p.methodKey))
      throw new HttpError(409, "invalid_transition", "The payment is in an unknown state");
    return p;
  };
  const verdictOrThrow = (v: RefundVerdict): Extract<RefundVerdict, { ok: true }> => {
    if (v.ok) return v;
    const status = v.code === "reason_required" ? "reason_required" : "invalid_transition";
    throw new HttpError(
      409,
      status,
      "The refund cannot move to that state",
      `Allowed next states: ${v.allowed.join(", ") || "none"}`,
    );
  };
  /** The amount rule with the payment locked and the sums as they are now. */
  const amountOrThrow = async (
    q: Queryable,
    shopId: string,
    p: PaymentFacts,
    amountMinor: number,
  ): Promise<void> => {
    const committed = await repo.committedMinor(q, shopId, p.id);
    const r = checkRefundAmount(p.status, p.amountMinor, committed, amountMinor);
    if (r.ok) return;
    if (r.code === "payment_not_paid")
      throw new HttpError(409, "payment_not_paid", "Only a paid payment can be refunded");
    if (r.code === "exceeds_payment")
      throw new HttpError(409, "exceeds_payment", "The refunds would be more than the payment");
    throw new HttpError(422, "validation_error", "The refund amount is not valid");
  };
  const move = async (
    q: Queryable,
    shopId: string,
    r: RefundRow,
    to: RefundStatus,
    reason: string | null,
  ): Promise<RefundRow> => {
    const updated = await repo.transition(q, shopId, r.id, {
      version: r.version,
      from: r.status,
      to,
      reason,
    });
    if (!updated) throw conflict();
    return updated;
  };
  const audit = (
    q: Queryable,
    shopId: string,
    by: RefundActorRef,
    action: string,
    r: RefundRow,
    after: Record<string, unknown>,
    before: Record<string, unknown> | null,
    requestId?: string,
  ) =>
    writeAudit(q, {
      shopId,
      actor: auditActor(by),
      action,
      entityType: "refund",
      entityId: r.id,
      before,
      after,
      ...(requestId ? { requestId } : {}),
    });

  /** The body of `open`, on the transaction `q` of the caller (phase 130: the AI's tool writes through the ONE transaction of its call). */
  const openWith = async (
    q: Queryable,
    by: RefundActorRef,
    shopId: string,
    paymentId: string,
    input: ReturnType<typeof openRefundSchema.parse>,
    requestId?: string,
  ): Promise<{ refund: RefundView; created: boolean }> => {
    const pid = paymentIdSchema.safeParse(paymentId);
    if (!pid.success) throw new HttpError(404, "payment_not_found", "Payment not found");
    const existing = await repo.findByKey(q, shopId, input.idempotencyKey);
    if (existing) {
      if (
        existing.paymentId !== pid.data ||
        existing.amountMinor !== input.amountMinor ||
        existing.reasonCode !== input.reasonCode
      ) {
        throw new HttpError(
          409,
          "idempotency_conflict",
          "This key was already used for a different refund",
        );
      }
      return { refund: toRefundView(existing), created: false };
    }
    // The payment is locked from here to the end of the transaction: two requests, or a request and an approval, take turns.
    const payment = await loadPayment(q, shopId, pid.data, true);
    if (
      by.kind === "ai" &&
      !aiRefundRequestAllowed(
        await repo.aiRequestsSince(q, shopId, new Date(now().getTime() - DAY_MS)),
      )
    ) {
      throw new HttpError(
        429,
        "ai_refund_limit",
        "The AI has opened as many refund requests today as it may; a person must look at them first",
      );
    }
    await amountOrThrow(q, shopId, payment, input.amountMinor);
    const mode = refundModeFor(
      payment.methodKey,
      payment.methodKey === "gateway_link" && providerCanRefund(payment.providerKey),
    );
    verdictOrThrow(
      checkRefundTransition({
        from: null,
        to: "requested",
        actor: actorOf(by),
        mode,
        requestedBy: actorOf(by),
        facts: { amountFits: true, reasonCodeValid: true },
      }),
    );
    const refund = await repo.insert(q, shopId, {
      paymentId: payment.id,
      orderId: payment.orderId,
      returnId: input.returnId,
      amountMinor: input.amountMinor,
      currency: payment.currency,
      mode,
      reasonCode: input.reasonCode,
      requestedByType: actorOf(by),
      idempotencyKey: input.idempotencyKey,
    });
    await audit(
      q,
      shopId,
      by,
      "refund.open",
      refund,
      {
        payment_id: payment.id,
        order_id: payment.orderId,
        amount_minor: refund.amountMinor,
        currency: refund.currency,
        mode,
        reason_code: refund.reasonCode,
        requested_by: refund.requestedByType,
      },
      null,
      requestId,
    );
    return { refund: toRefundView(refund), created: true };
  };

  const self: RefundsService = {
    open: (by, shopId, paymentId, body, requestId) => {
      const b = openRefundSchema.safeParse(body);
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      const input = b.data;
      return inTx(by, shopId, (q) => openWith(q, by, shopId, paymentId, input, requestId));
    },

    openIn: (q, by, shopId, paymentId, body, requestId) => {
      const b = openRefundSchema.safeParse(body);
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      return openWith(q, by, shopId, paymentId, b.data, requestId);
    },

    get: (userId, shopId, refundId) =>
      guard(() =>
        tx.inShopTx(userId, shopId, async (q) => {
          const id = refundIdSchema.safeParse(refundId);
          if (!id.success) throw notFound();
          const r = await repo.get(q, shopId, id.data, false);
          if (!r) throw notFound();
          return toRefundView(r);
        }),
      ),

    listForPayment: (userId, shopId, paymentId) =>
      guard(() =>
        tx.inShopTx(userId, shopId, async (q) => {
          const id = paymentIdSchema.safeParse(paymentId);
          if (!id.success) throw new HttpError(404, "payment_not_found", "Payment not found");
          return (await repo.listByPayment(q, shopId, id.data)).map(toRefundView);
        }),
      ),

    listForOrder: (userId, shopId, orderId) =>
      guard(() =>
        tx.inShopTx(userId, shopId, async (q) => {
          const id = orderIdSchema.safeParse(orderId);
          if (!id.success) throw new HttpError(404, "order_not_found", "Order not found");
          return (await repo.listByOrder(q, shopId, id.data)).map(toRefundView);
        }),
      ),

    listByStatus: (userId, shopId, statuses, limit) =>
      guard(() =>
        tx.inShopTx(userId, shopId, async (q) => {
          const wanted = [...new Set(statuses)];
          if (
            wanted.length === 0 ||
            wanted.length > 6 ||
            wanted.some((s) => !(REFUND_STATUSES as readonly string[]).includes(s))
          )
            throw invalid([]);
          return (
            await repo.listByStatus(q, shopId, wanted, Math.min(Math.max(limit ?? 50, 1), 50))
          ).map(toRefundView);
        }),
      ),

    approve: (userId, shopId, refundId, body, requestId) => {
      const b = approveRefundSchema.safeParse(body);
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      const by: RefundActorRef = { kind: "merchant", userId };
      return inTx(by, shopId, async (q) => {
        const r = await load(q, shopId, refundId, b.data.expectedVersion);
        const payment = await loadPayment(q, shopId, r.paymentId, true);
        // The sums as they are now: a request that fitted when it was opened may not fit any more. A `requested` refund is not in the sum.
        await amountOrThrow(q, shopId, payment, r.amountMinor);
        verdictOrThrow(
          checkRefundTransition({
            from: r.status,
            to: "approved",
            actor: "merchant",
            mode: r.mode,
            facts: { amountFits: true },
          }),
        );
        const updated = await move(q, shopId, r, "approved", null);
        await audit(
          q,
          shopId,
          by,
          "refund.approve",
          r,
          { status: "approved", amount_minor: r.amountMinor, version: updated.version },
          { status: r.status, version: r.version },
          requestId,
        );
        return toRefundView(updated);
      });
    },

    reject: (userId, shopId, refundId, body, requestId) => {
      const b = rejectRefundSchema.safeParse(body);
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      const by: RefundActorRef = { kind: "merchant", userId };
      return inTx(by, shopId, async (q) => {
        const r = await load(q, shopId, refundId, b.data.expectedVersion);
        verdictOrThrow(
          checkRefundTransition({
            from: r.status,
            to: "rejected",
            actor: "merchant",
            mode: r.mode,
            reason: b.data.reason,
          }),
        );
        const updated = await move(q, shopId, r, "rejected", b.data.reason);
        await audit(
          q,
          shopId,
          by,
          "refund.reject",
          r,
          { status: "rejected", version: updated.version },
          { status: r.status, version: r.version },
          requestId,
        );
        return toRefundView(updated);
      });
    },

    complete: (userId, shopId, refundId, body, requestId) => {
      const b = completeRefundSchema.safeParse(body);
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      const by: RefundActorRef = { kind: "merchant", userId };
      return inTx(by, shopId, async (q) => {
        const r = await load(q, shopId, refundId, b.data.expectedVersion);
        // Only a manual refund is completed by a person. A provider refund is completed by the system after its own read of the provider (not built yet).
        verdictOrThrow(
          checkRefundTransition({
            from: r.status,
            to: "completed",
            actor: "merchant",
            mode: r.mode,
            facts: { moneyReturnedStated: b.data.moneyReturned },
          }),
        );
        const updated = await move(q, shopId, r, "completed", null);
        // The database trigger has added the refund to the payment in the same statement; read it back.
        const payment = await loadPayment(q, shopId, r.paymentId, false);
        await audit(
          q,
          shopId,
          by,
          "refund.complete",
          r,
          {
            status: "completed",
            amount_minor: r.amountMinor,
            payment_status: payment.status,
            payment_refunded_minor: payment.refundedMinor,
            version: updated.version,
          },
          { status: r.status, version: r.version },
          requestId,
        );
        return {
          refund: toRefundView(updated),
          payment: { status: payment.status, refundedMinor: payment.refundedMinor },
        };
      });
    },

    fail: (by, shopId, refundId, body, requestId) => {
      const b = failRefundSchema.safeParse(body);
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      return inTx(by, shopId, async (q) => {
        const r = await load(q, shopId, refundId, b.data.expectedVersion);
        verdictOrThrow(
          checkRefundTransition({
            from: r.status,
            to: "failed",
            actor: actorOf(by),
            mode: r.mode,
            reason: b.data.reason,
          }),
        );
        const updated = await move(q, shopId, r, "failed", b.data.reason);
        await audit(
          q,
          shopId,
          by,
          "refund.fail",
          r,
          { status: "failed", version: updated.version },
          { status: r.status, version: r.version },
          requestId,
        );
        return toRefundView(updated);
      });
    },

    openForCancelledOrder: async (shopId, orderId) => {
      const oid = orderIdSchema.safeParse(orderId);
      if (!oid.success) return { opened: 0 };
      const by: RefundActorRef = { kind: "system" };
      const payments = await inTx(by, shopId, (q) => repo.paidPaymentsOfOrder(q, shopId, oid.data));
      let opened = 0;
      for (const p of payments) {
        const left = await inTx(
          by,
          shopId,
          async (q) => p.amountMinor - (await repo.committedMinor(q, shopId, p.id)),
        );
        if (left <= 0) continue;
        try {
          const r = await self.open(by, shopId, p.id, {
            amountMinor: left,
            reasonCode: "order_cancelled_after_payment",
            idempotencyKey: `order-cancelled:${p.id}`,
          });
          if (r.created) opened += 1;
        } catch (err) {
          // A payment that is no longer refundable, or already fully promised, is a finished question; anything else is for the caller to retry.
          if (!(err instanceof HttpError) || err.status >= 500 || err.code === "version_conflict")
            throw err;
        }
      }
      return { opened };
    },
  };
  return self;
}
