import { checkPaymentTransition } from "@chatdukan/shared";
import type { PaymentStatus } from "@chatdukan/shared";
import { writeAudit } from "../../../audit/audit-log.js";
import type { AuditActor } from "../../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import { HttpError } from "../../../problem.js";
import type { PaymentRow, PaymentsRepo } from "../repo.js";
import { createLinkSchema, paymentIdSchema } from "../schemas.js";
import { mapPaymentDbError, toPaymentView } from "../service.js";
import type { PaymentActorRef, PaymentView } from "../service.js";
import type {
  GatewayAccount,
  GatewayCredentials,
  GatewayPaymentFacts,
  PaymentGateway,
} from "./port.js";
import type { GatewayRegistry } from "./registry.js";

/**
 * Phase 107 (old name 37, part 1): the GATEWAY SERVICE. It joins the port of a gateway adapter to the payment service rules:
 *  - `createLink`: asks the merchant's gateway for a checkout link of one pending link payment and stores the link and the provider's id;
 *  - `applyGatewayEvent`: a verified webhook only says "look at this payment". We ask the provider ourselves (`fetchPayment`), compare its amount, currency
 *    and reference with OUR payment, and only then move the payment as the SYSTEM (`authorized`, `confirmed` or `failed`), with level `provider_confirmed`.
 * A network call never runs inside a database transaction: read, call, then write with the version that was read (a change in between is a 409, the retry of
 * the inbox then decides again). The provider's own words (error texts, bodies) are never passed on to the caller or written to the audit log.
 * No adapter is registered in this phase; the first one and the merchant's connection are phase 108.
 */
export type GatewayEventResult =
  | { applied: true; status: PaymentStatus }
  | {
      applied: false;
      reason:
        | "unknown_payment"
        | "already_settled"
        | "not_connected"
        | "gateway_unavailable"
        | "no_change"
        | "mismatch"
        | "late_payment";
    };

export interface GatewayEventRef {
  providerKey: string;
  externalPaymentId: string;
}

export interface PaymentGatewayService {
  /** A merchant (or the system) asks for the checkout link of a pending link payment. A payment that already has its link answers with it. */
  createLink(
    by: PaymentActorRef,
    shopId: string,
    paymentId: string,
    body: unknown,
    requestId?: string,
  ): Promise<PaymentView>;
  /** System: one verified provider event about one payment. Safe to run twice; a mismatch or a late payment is written to the audit log and changes nothing. */
  applyGatewayEvent(
    shopId: string,
    ref: GatewayEventRef,
    requestId?: string,
  ): Promise<GatewayEventResult>;
}

export const unavailablePaymentGatewayService: PaymentGatewayService = new Proxy(
  {} as PaymentGatewayService,
  {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  },
);

/** How long we wait for a provider (one call). */
export const GATEWAY_TIMEOUT_MS = 15_000;
const URL_MAX = 2000;

async function withTimeout<T>(run: () => Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      run(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
const gatewayError = (): HttpError =>
  new HttpError(502, "gateway_error", "The payment gateway did not answer in a usable way");

function validLink(url: unknown): url is string {
  if (typeof url !== "string" || url.length > URL_MAX || !url.startsWith("https://")) return false;
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

export function createPaymentGatewayService(deps: {
  tx: TxRunner;
  repo: PaymentsRepo;
  registry: GatewayRegistry;
  credentials: GatewayCredentials;
  now?: () => Date;
  timeoutMs?: number;
}): PaymentGatewayService {
  const { tx, repo, registry, credentials } = deps;
  const timeoutMs = deps.timeoutMs ?? GATEWAY_TIMEOUT_MS;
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

  /** The adapter and the merchant's credentials for one payment, or why not. */
  const resolve = async (
    p: PaymentRow,
    shopId: string,
  ): Promise<
    { gateway: PaymentGateway; account: GatewayAccount } | "not_connected" | "gateway_unavailable"
  > => {
    if (p.providerKey === null || p.integrationAccountId === null) return "not_connected";
    const gateway = registry.get(p.providerKey);
    if (!gateway) return "gateway_unavailable";
    const account = await credentials.load(shopId, p.integrationAccountId, p.providerKey);
    return account === null ? "not_connected" : { gateway, account };
  };

  return {
    createLink: async (by, shopId, paymentId, body, requestId) => {
      const b = createLinkSchema.safeParse(body);
      if (!b.success)
        throw new HttpError(
          422,
          "validation_error",
          "Validation failed",
          undefined,
          {},
          b.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })),
        );
      const id = paymentIdSchema.safeParse(paymentId);
      if (!id.success) throw new HttpError(404, "payment_not_found", "Payment not found");

      // 1. Read and check, in a transaction.
      const first = await inTx(by, shopId, async (q) => {
        const p = await repo.get(q, shopId, id.data, false);
        if (!p) throw new HttpError(404, "payment_not_found", "Payment not found");
        if (b.data.expectedVersion !== undefined && p.version !== b.data.expectedVersion)
          throw new HttpError(
            409,
            "version_conflict",
            "The payment was changed by someone else; reload it",
          );
        if (p.methodKey !== "gateway_link")
          throw new HttpError(409, "not_link_payment", "Only a link payment has a checkout link");
        if (p.status !== "pending")
          throw new HttpError(
            409,
            "invalid_transition",
            "The payment cannot get a link in this state",
          );
        if (p.paymentLinkUrl !== null) return { payment: p, resolved: null as null };
        const r = await resolve(p, shopId);
        if (r === "not_connected")
          throw new HttpError(
            409,
            "gateway_not_connected",
            "The gateway account of this payment is not connected",
          );
        if (r === "gateway_unavailable")
          throw new HttpError(
            409,
            "gateway_unavailable",
            "This gateway is not available on this server",
          );
        return { payment: p, resolved: r };
      });
      if (first.resolved === null) return toPaymentView(first.payment);
      const { gateway, account } = first.resolved;
      const p = first.payment;

      // 2. Ask the provider, outside any transaction.
      let created;
      try {
        created = await withTimeout(
          () =>
            gateway.createLink(account, {
              reference: p.id,
              amountMinor: p.amountMinor,
              currency: p.currency,
              description: "Order payment",
              expiresAt: p.expiresAt === null ? null : new Date(p.expiresAt),
            }),
          timeoutMs,
        );
      } catch {
        throw gatewayError();
      }
      if (
        !validLink(created.linkUrl) ||
        typeof created.externalPaymentId !== "string" ||
        created.externalPaymentId.length < 1 ||
        created.externalPaymentId.length > 200
      )
        throw gatewayError();
      // The shorter of the two clocks wins: a provider link that dies earlier than ours is adopted, a longer one is not.
      const sooner =
        created.expiresAt !== null &&
        (p.expiresAt === null || created.expiresAt.getTime() < Date.parse(p.expiresAt))
          ? created.expiresAt
          : null;

      // 3. Store, with the version that was read.
      return inTx(by, shopId, async (q) => {
        const now = await repo.get(q, shopId, p.id, true);
        if (!now || now.version !== p.version || now.status !== "pending")
          throw new HttpError(
            409,
            "version_conflict",
            "The payment was changed by someone else; reload it",
          );
        const updated = await repo.setLink(q, shopId, p.id, {
          version: p.version,
          linkUrl: created.linkUrl,
          externalPaymentId: created.externalPaymentId,
          expiresAt: sooner,
        });
        if (!updated)
          throw new HttpError(
            409,
            "version_conflict",
            "The payment was changed by someone else; reload it",
          );
        await writeAudit(q, {
          shopId,
          actor: auditActor(by),
          action: "payment.link_created",
          entityType: "payment",
          entityId: p.id,
          before: { version: p.version },
          after: { provider: p.providerKey, version: updated.version },
          ...(requestId ? { requestId } : {}),
        });
        return toPaymentView(updated);
      });
    },

    applyGatewayEvent: async (shopId, ref, requestId) => {
      const system: PaymentActorRef = { kind: "system" };
      // 1. Find the payment and the adapter.
      type Step =
        | { kind: "done"; result: GatewayEventResult }
        | {
            kind: "go";
            payment: PaymentRow;
            resolved: { gateway: PaymentGateway; account: GatewayAccount };
          };
      const first = await inTx(system, shopId, async (q): Promise<Step> => {
        const p = await repo.findByExternal(q, shopId, ref.providerKey, ref.externalPaymentId);
        if (!p || p.methodKey !== "gateway_link")
          return { kind: "done", result: { applied: false, reason: "unknown_payment" } };
        if (
          p.status === "confirmed" ||
          p.status === "partially_refunded" ||
          p.status === "refunded"
        )
          return { kind: "done", result: { applied: false, reason: "already_settled" } };
        const r = await resolve(p, shopId);
        if (r === "not_connected" || r === "gateway_unavailable")
          return { kind: "done", result: { applied: false, reason: r } };
        return { kind: "go", payment: p, resolved: r };
      });
      if (first.kind === "done") return first.result;
      const { gateway, account } = first.resolved;
      const p = first.payment;

      // 2. The provider's own answer, outside any transaction. A failure here is thrown: the inbox retries the event with backoff.
      let facts: GatewayPaymentFacts;
      try {
        facts = await withTimeout(
          () => gateway.fetchPayment(account, ref.externalPaymentId),
          timeoutMs,
        );
      } catch {
        throw gatewayError();
      }

      // 3. Decide and write.
      return inTx(system, shopId, async (q): Promise<GatewayEventResult> => {
        const now = await repo.get(q, shopId, p.id, true);
        if (!now) return { applied: false, reason: "unknown_payment" };
        if (now.version !== p.version || now.status !== p.status)
          throw new HttpError(
            409,
            "version_conflict",
            "The payment was changed meanwhile; the event will be tried again",
          );
        const audit = (action: string, after: Record<string, unknown>) =>
          writeAudit(q, {
            shopId,
            actor: { type: "system" },
            action,
            entityType: "payment",
            entityId: p.id,
            before: { status: p.status, version: p.version },
            after,
            ...(requestId ? { requestId } : {}),
          });

        const matches =
          facts.externalPaymentId === ref.externalPaymentId &&
          (facts.reference === null || facts.reference === p.id);
        const money = facts.amountMinor === p.amountMinor && facts.currency === p.currency;
        const needsMoney = facts.state === "paid" || facts.state === "authorized";
        if (!matches || (needsMoney && !money)) {
          await audit("payment.gateway_mismatch", {
            state: facts.state,
            id_matches: matches,
            amount_matches: money,
          });
          return { applied: false, reason: "mismatch" };
        }
        if (facts.state === "pending") return { applied: false, reason: "no_change" };

        const live = p.status === "pending" || p.status === "authorized";
        if (facts.state === "paid" && !live) {
          // Money arrived on a payment that already ended (failed or cancelled). Nothing moves; the merchant must see it.
          await audit("payment.late_payment", { state: facts.state, status: p.status });
          return { applied: false, reason: "late_payment" };
        }
        if (!live) return { applied: false, reason: "no_change" };

        const to: PaymentStatus =
          facts.state === "paid"
            ? "confirmed"
            : facts.state === "authorized"
              ? "authorized"
              : "failed";
        if (to === "authorized" && p.status === "authorized")
          return { applied: false, reason: "no_change" };
        const reason = to === "failed" ? `gateway_${facts.state}` : undefined;
        const v = checkPaymentTransition({
          from: p.status,
          to,
          actor: "system",
          method: p.methodKey,
          facts: { providerConfirmed: to !== "failed" },
          ...(reason ? { reason } : {}),
        });
        if (!v.ok) return { applied: false, reason: "no_change" };
        const level = v.verification === "unchanged" ? p.verificationLevel : v.verification;
        const updated = await repo.transition(q, shopId, p.id, {
          version: p.version,
          from: p.status,
          to,
          level,
          reason: reason ?? null,
        });
        if (!updated)
          throw new HttpError(
            409,
            "version_conflict",
            "The payment was changed meanwhile; the event will be tried again",
          );
        await audit(`payment.gateway_${to}`, { status: to, level, version: updated.version });
        return { applied: true, status: to };
      });
    },
  };
}
