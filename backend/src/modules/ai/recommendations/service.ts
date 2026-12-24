import type { RecommendationKind, RecommendationStatus, RefundReason } from "@chatdukan/shared";
import { writeAudit } from "../../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import { HttpError } from "../../../problem.js";
import type { RefundsService, RefundView } from "../../refunds/index.js";
import type { RecommendationRow, RecommendationsRepo } from "./repo.js";

/**
 * Phase 124 (old name 39A, part 4a): what a PERSON can do with the refund recommendations of the merchant AI. No migration of its own beyond 52, no screen yet (phase 126).
 *   - read the list and one recommendation;
 *   - DISMISS one (a code for the reason);
 *   - CONVERT one into a refund REQUEST: the refund service of phase 112 opens the request in the person's name (the amount is checked again there, with the payment locked),
 *     then the recommendation is marked `converted` and points at the refund.
 * Rules that matter:
 *   - nothing here approves, completes or fails a refund and nothing moves money: the person still has to approve the request on the refund routes;
 *   - the AI has no call here (the table has no AI write path for these moves; the trigger of migration 52 allows only a person with `refunds.approve`);
 *   - the two steps of a conversion are two transactions (the refund service owns its own). The refund key comes from the screen and stays the same on a retry, so a
 *     crash or a lost answer between the two steps is repaired by repeating the same call: the same request comes back (created = false) and the mark is made.
 *     If somebody else decides the recommendation between the two steps, the request stays (the person sees it in the refund queue and may reject it) and the call is a 409.
 */
export interface RecommendationView {
  id: string;
  kind: RecommendationKind;
  orderId: string | null;
  paymentId: string | null;
  deliveryId: string | null;
  returnId: string | null;
  currency: string;
  maxRefundableMinor: number;
  suggestedAmountMinor: number;
  reasonCode: RefundReason;
  confidence: "low" | "medium" | "high";
  rationale: string;
  status: RecommendationStatus;
  statusReason: string | null;
  convertedToId: string | null;
  decidedAt: string | null;
  version: number;
  createdAt: string;
}
export interface ListInput {
  status?: RecommendationStatus | undefined;
  orderId?: string | undefined;
  paymentId?: string | undefined;
  limit?: number | undefined;
}
export interface DismissInput {
  expectedVersion: number;
  reasonCode?: string | undefined;
}
export interface ConvertInput {
  expectedVersion: number;
  amountMinor?: number | undefined;
  reasonCode?: RefundReason | undefined;
  idempotencyKey: string;
}
export interface ConvertedRecommendation {
  recommendation: RecommendationView;
  refund: RefundView;
  created: boolean;
}

export interface RecommendationsService {
  list(userId: string, shopId: string, input: ListInput): Promise<RecommendationView[]>;
  get(userId: string, shopId: string, id: string): Promise<RecommendationView>;
  dismiss(
    userId: string,
    shopId: string,
    id: string,
    input: DismissInput,
    requestId?: string,
  ): Promise<RecommendationView>;
  convert(
    userId: string,
    shopId: string,
    id: string,
    input: ConvertInput,
    requestId?: string,
  ): Promise<ConvertedRecommendation>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailableRecommendationsService: RecommendationsService =
  unavailable<RecommendationsService>();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const notFound = (): HttpError =>
  new HttpError(404, "recommendation_not_found", "Recommendation not found");
const conflict = (): HttpError =>
  new HttpError(
    409,
    "version_conflict",
    "The recommendation was changed by someone else; reload it",
  );
const closed = (): HttpError =>
  new HttpError(409, "recommendation_closed", "This recommendation was already decided");

/** Refusals of the trigger and the rights of migration 52 as clear answers. Anything else goes to the error handler. */
export function mapRecommendationDbError(err: unknown): unknown {
  const code =
    typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  switch (code) {
    case "42501":
    case "CD140":
      return new HttpError(403, "forbidden", "You may not decide on recommendations in this shop");
    case "CD138":
    case "CD139":
      return closed();
    case "CD141":
      return new HttpError(
        409,
        "refund_mismatch",
        "The refund request does not belong to this recommendation",
      );
    case "23514":
    case "23503":
      return new HttpError(
        422,
        "validation_error",
        "The decision does not meet the rules of the database",
      );
    default:
      return err;
  }
}

export const toRecommendationView = (r: RecommendationRow): RecommendationView => ({
  id: r.id,
  kind: r.kind,
  orderId: r.orderId,
  paymentId: r.paymentId,
  deliveryId: r.deliveryId,
  returnId: r.returnId,
  currency: r.currency,
  maxRefundableMinor: r.maxRefundableMinor,
  suggestedAmountMinor: r.suggestedAmountMinor,
  reasonCode: r.reasonCode,
  confidence: r.confidence,
  rationale: r.rationale,
  status: r.status,
  statusReason: r.statusReason,
  convertedToId: r.convertedToId,
  decidedAt: r.decidedAt,
  version: r.version,
  createdAt: r.createdAt,
});

export function createRecommendationsService(deps: {
  tx: TxRunner;
  repo: RecommendationsRepo;
  refunds: Pick<RefundsService, "open">;
}): RecommendationsService {
  const { tx, repo, refunds } = deps;
  const guard = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (err) {
      throw mapRecommendationDbError(err);
    }
  };
  const inShop = <T>(
    userId: string,
    shopId: string,
    fn: (q: Queryable) => Promise<T>,
  ): Promise<T> => guard(() => tx.inShopTx(userId, shopId, fn));
  const idOrThrow = (id: string): string => {
    if (!UUID.test(id)) throw notFound();
    return id;
  };

  return {
    list: (userId, shopId, input) =>
      inShop(userId, shopId, async (q) => {
        const orderId = input.orderId !== undefined ? idOrThrow(input.orderId) : undefined;
        const paymentId = input.paymentId !== undefined ? idOrThrow(input.paymentId) : undefined;
        const rows = await repo.list(q, shopId, {
          status: input.status ?? "open",
          limit: Math.min(Math.max(input.limit ?? 50, 1), 50),
          ...(orderId !== undefined ? { orderId } : {}),
          ...(paymentId !== undefined ? { paymentId } : {}),
        });
        return rows.map(toRecommendationView);
      }),

    get: (userId, shopId, id) =>
      inShop(userId, shopId, async (q) => {
        const r = await repo.get(q, shopId, idOrThrow(id));
        if (!r) throw notFound();
        return toRecommendationView(r);
      }),

    dismiss: (userId, shopId, id, input, requestId) =>
      inShop(userId, shopId, async (q) => {
        const rec = await repo.get(q, shopId, idOrThrow(id));
        if (!rec) throw notFound();
        if (rec.status !== "open") throw closed();
        if (rec.version !== input.expectedVersion) throw conflict();
        const updated = await repo.dismiss(q, shopId, rec.id, {
          version: rec.version,
          userId,
          reasonCode: input.reasonCode ?? null,
        });
        if (!updated) throw conflict();
        await writeAudit(q, {
          shopId,
          actor: { type: "user", id: userId },
          action: "ai_recommendation.dismiss",
          entityType: "ai_recommendation",
          entityId: rec.id,
          before: { status: "open", version: rec.version },
          after: {
            status: "dismissed",
            reason_code: input.reasonCode ?? null,
            version: updated.version,
          },
          ...(requestId ? { requestId } : {}),
        });
        return toRecommendationView(updated);
      }),

    convert: async (userId, shopId, id, input, requestId) => {
      const rec = await inShop(userId, shopId, async (q) => {
        const r = await repo.get(q, shopId, idOrThrow(id));
        if (!r) throw notFound();
        return r;
      });
      if (rec.status !== "open") throw closed();
      if (rec.version !== input.expectedVersion) throw conflict();
      if (rec.kind !== "refund" || rec.paymentId === null)
        throw new HttpError(
          409,
          "recommendation_not_convertible",
          "Only a refund recommendation can become a refund request",
        );
      const amountMinor = input.amountMinor ?? rec.suggestedAmountMinor;
      // The ceiling is what the database computed for the recommendation. The refund service checks the amount again against the payment as it is now.
      if (amountMinor > rec.maxRefundableMinor)
        throw new HttpError(
          422,
          "amount_too_high",
          "The amount is more than the recommendation allowed",
        );
      const reasonCode = input.reasonCode ?? rec.reasonCode;
      const opened = await refunds.open(
        { kind: "merchant", userId },
        shopId,
        rec.paymentId,
        { amountMinor, reasonCode, idempotencyKey: input.idempotencyKey },
        requestId,
      );
      const updated = await inShop(userId, shopId, async (q) => {
        const u = await repo.convert(q, shopId, rec.id, {
          version: rec.version,
          userId,
          refundId: opened.refund.id,
        });
        if (!u) throw conflict();
        await writeAudit(q, {
          shopId,
          actor: { type: "user", id: userId },
          action: "ai_recommendation.convert",
          entityType: "ai_recommendation",
          entityId: rec.id,
          before: { status: "open", version: rec.version },
          after: {
            status: "converted",
            refund_id: opened.refund.id,
            amount_minor: opened.refund.amountMinor,
            version: u.version,
          },
          ...(requestId ? { requestId } : {}),
        });
        return u;
      });
      return {
        recommendation: toRecommendationView(updated),
        refund: opened.refund,
        created: opened.created,
      };
    },
  };
}
