import {
  canSettleCod,
  checkCodCollection,
  checkDeliveryTransition,
  deliveryEventsFor,
} from "@chatdukan/shared";
import type {
  DeliveryActor,
  DeliveryFailureReason,
  DeliveryMethod,
  DeliveryStatus,
  DeliveryVerdict,
} from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { AuditActor } from "../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../db/pool.js";
import type { Outbox } from "../../jobs/outbox.js";
import { HttpError } from "../../problem.js";
import type { DeliveriesRepo, DeliveryEventRow, DeliveryRow } from "./repo.js";
import {
  assignDeliverySchema,
  cancelDeliverySchema,
  courierReportSchema,
  deliveryIdSchema,
  failDeliverySchema,
  listDeliveriesSchema,
  openDeliverySchema,
  orderIdSchema,
  recordCashSchema,
  stepDeliverySchema,
} from "./schemas.js";

/**
 * Phase 117 (old name 39, part 3): the DELIVERY SERVICE. No route (phase 118), no migration, no screen. Each call is ONE transaction: a shop transaction of the
 * verified person for the merchant's and the rider's calls, a job transaction (actor `system`) for the courier's reports. The rules are the pure code of phase 115
 * (`checkDeliveryTransition`, `checkCodCollection`, `canSettleCod`); migration 49 repeats them as a second line of defense. What only this service can do: tell a
 * merchant from a rider the way the trigger does (from the member's permissions), establish the facts of the guards (the rider is the assignee, the cash is
 * recorded, the cash is due), read a courier's report, and write the outbox events. Rules that matter most:
 *   - the AI has NO call here and no actor: a guard test reads this file;
 *   - this service never writes an order or a payment: it writes `delivery.*` events in the same transaction as the move; the order service reacts (phase 118);
 *   - cash first: a delivery with cash due is delivered only after the collected cash is recorded; a shortage or an excess is recorded with its size, not refused;
 *   - the settlement is the merchant's, once, and the COD payment is NOT confirmed here (event `delivery.cod_settled`, phase 118).
 */
export interface DeliveryView {
  id: string;
  orderId: string;
  method: DeliveryMethod;
  courierKey: string | null;
  assigneeUserId: string | null;
  status: DeliveryStatus;
  currency: string;
  codAmountMinor: number | null;
  codCollectedMinor: number | null;
  codCollectedAt: string | null;
  codSettledAt: string | null;
  failureReasonCode: DeliveryFailureReason | null;
  statusReason: string | null;
  attempts: number;
  trackingNumber: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}
export type DeliveryOpener = { kind: "merchant"; userId: string } | { kind: "system" };
export interface CashRecord {
  delivery: DeliveryView;
  cash: {
    dueMinor: number;
    collectedMinor: number;
    matches: boolean;
    shortMinor: number;
    overMinor: number;
  };
}
export interface DeliveryEventView {
  fromStatus: DeliveryStatus | null;
  toStatus: DeliveryStatus;
  actorType: "user" | "system";
  reasonCode: string | null;
  reason: string | null;
  createdAt: string;
}

export interface DeliveriesService {
  /** Opens a delivery for a confirmed (or fulfilling) order. A repeated key answers with the delivery that exists. */
  open(
    by: DeliveryOpener,
    shopId: string,
    orderId: string,
    body: unknown,
    requestId?: string,
  ): Promise<{ delivery: DeliveryView; created: boolean }>;
  /** Merchant: gives an own rider delivery to an active rider. */
  assign(
    userId: string,
    shopId: string,
    deliveryId: string,
    body: unknown,
    requestId?: string,
  ): Promise<DeliveryView>;
  /** Rider (his own) or merchant. */
  pickUp(
    userId: string,
    shopId: string,
    deliveryId: string,
    body: unknown,
    requestId?: string,
  ): Promise<DeliveryView>;
  startTransit(
    userId: string,
    shopId: string,
    deliveryId: string,
    body: unknown,
    requestId?: string,
  ): Promise<DeliveryView>;
  /** Records the cash the rider collected, once, while the goods are on the way. */
  recordCash(
    userId: string,
    shopId: string,
    deliveryId: string,
    body: unknown,
    requestId?: string,
  ): Promise<CashRecord>;
  /** Cash first: with cash due, this is refused until `recordCash` was done. */
  deliver(
    userId: string,
    shopId: string,
    deliveryId: string,
    body: unknown,
    requestId?: string,
  ): Promise<DeliveryView>;
  fail(
    userId: string,
    shopId: string,
    deliveryId: string,
    body: unknown,
    requestId?: string,
  ): Promise<DeliveryView>;
  /** Merchant: the goods are back at the shop. */
  returnBack(
    userId: string,
    shopId: string,
    deliveryId: string,
    body: unknown,
    requestId?: string,
  ): Promise<DeliveryView>;
  /** Merchant: before the goods leave. A reason is required. */
  cancel(
    userId: string,
    shopId: string,
    deliveryId: string,
    body: unknown,
    requestId?: string,
  ): Promise<DeliveryView>;
  /** Merchant: the rider handed the cash over. Once. The COD payment is confirmed by the order and payment side (phase 118). */
  settle(
    userId: string,
    shopId: string,
    deliveryId: string,
    body: unknown,
    requestId?: string,
  ): Promise<DeliveryView>;
  /** System: a courier's report. A report for the state the delivery is already in, or one that would move it back, is ignored (`applied: false`). */
  courierReport(
    shopId: string,
    deliveryId: string,
    body: unknown,
    requestId?: string,
  ): Promise<{ delivery: DeliveryView; applied: boolean }>;
  get(userId: string, shopId: string, deliveryId: string): Promise<DeliveryView>;
  listForOrder(userId: string, shopId: string, orderId: string): Promise<DeliveryView[]>;
  /** A merchant sees the deliveries of the shop, a rider his own (row security). */
  list(userId: string, shopId: string, query: unknown): Promise<DeliveryView[]>;
  history(userId: string, shopId: string, deliveryId: string): Promise<DeliveryEventView[]>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailableDeliveriesService: DeliveriesService = unavailable<DeliveriesService>();

const notFound = (): HttpError => new HttpError(404, "delivery_not_found", "Delivery not found");
const conflict = (): HttpError =>
  new HttpError(409, "version_conflict", "The delivery was changed by someone else; reload it");
const forbidden = (): HttpError =>
  new HttpError(403, "forbidden", "You may not change deliveries in this shop");
const invalid = (issues: { path: PropertyKey[]; message: string }[]): HttpError =>
  new HttpError(
    422,
    "validation_error",
    "Validation failed",
    undefined,
    {},
    issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })),
  );

/** Refusals of the delivery trigger and constraints (migration 49) as clear answers. Anything else goes to the error handler. */
export function mapDeliveryDbError(err: unknown): unknown {
  const code =
    typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  switch (code) {
    case "42501":
    case "CD125":
    case "CD130":
      return forbidden();
    case "CD123":
      return new HttpError(
        409,
        "delivery_not_allowed",
        "A delivery cannot be opened for this order",
      );
    case "CD124":
    case "CD126":
    case "CD134":
      return new HttpError(
        409,
        "delivery_frozen",
        "This part of the delivery can no longer change",
      );
    case "CD127":
      return new HttpError(
        409,
        "delivery_finished",
        "The delivery is finished and does not change",
      );
    case "CD128":
      return conflict();
    case "CD129":
      return new HttpError(409, "invalid_transition", "The delivery cannot move to that state");
    case "CD131":
      return new HttpError(
        422,
        "assignee_not_rider",
        "The assignee must be an active member with the rider role",
      );
    case "CD132":
      return new HttpError(409, "cash_rule", "The cash on delivery rules refuse this");
    case "CD133":
      return new HttpError(
        409,
        "reason_required",
        "A failure needs a reason code and a cancellation a reason",
      );
    case "23505":
      return new HttpError(
        409,
        "delivery_conflict",
        "This order already has an active delivery, or this key was used before",
      );
    case "23503":
    case "23514":
      return new HttpError(
        422,
        "validation_error",
        "The delivery does not meet the rules of the database",
      );
    default:
      return err;
  }
}

export const toDeliveryView = (r: DeliveryRow): DeliveryView => ({
  id: r.id,
  orderId: r.orderId,
  method: r.method,
  courierKey: r.courierKey,
  assigneeUserId: r.assigneeUserId,
  status: r.status,
  currency: r.currency,
  codAmountMinor: r.codAmountMinor,
  codCollectedMinor: r.codCollectedMinor,
  codCollectedAt: r.codCollectedAt,
  codSettledAt: r.codSettledAt,
  failureReasonCode: r.failureReasonCode,
  statusReason: r.statusReason,
  attempts: r.attempts,
  trackingNumber: r.trackingNumber,
  version: r.version,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});
const toEventView = (e: DeliveryEventRow): DeliveryEventView => ({
  fromStatus: e.fromStatus,
  toStatus: e.toStatus,
  actorType: e.actorType,
  reasonCode: e.reasonCode,
  reason: e.reason,
  createdAt: e.createdAt,
});

export function createDeliveriesService(deps: {
  tx: TxRunner;
  repo: DeliveriesRepo;
  outbox: Outbox;
  /** Is this courier key one the shop may book? The default accepts any well formed key; the courier phases (121, 122) give the real answer. */
  courierKnown?: (key: string) => boolean;
}): DeliveriesService {
  const { tx, repo, outbox } = deps;
  const courierKnown = deps.courierKnown ?? (() => true);

  const guard = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (err) {
      throw mapDeliveryDbError(err);
    }
  };
  const person = <T>(
    userId: string,
    shopId: string,
    fn: (q: Queryable) => Promise<T>,
  ): Promise<T> => guard(() => tx.inShopTx(userId, shopId, fn));
  const userActor = (userId: string): AuditActor => ({ type: "user", id: userId });

  /** The same rule as the trigger: `delivery.assign` makes a merchant, otherwise `delivery.update` makes a rider; anyone else is refused. */
  const actorOf = async (
    q: Queryable,
    shopId: string,
    userId: string,
  ): Promise<Extract<DeliveryActor, "merchant" | "rider">> => {
    const perms = await repo.permissions(q, shopId, userId);
    if (perms === null) throw forbidden();
    if (perms.includes("delivery.assign")) return "merchant";
    if (perms.includes("delivery.update")) return "rider";
    throw forbidden();
  };
  const load = async (
    q: Queryable,
    shopId: string,
    rawId: string,
    version?: number,
  ): Promise<DeliveryRow> => {
    const id = deliveryIdSchema.safeParse(rawId);
    if (!id.success) throw notFound();
    const r = await repo.get(q, shopId, id.data, true);
    if (!r) throw notFound();
    if (version !== undefined && r.version !== version) throw conflict();
    return r;
  };
  const verdictOrThrow = (v: DeliveryVerdict): void => {
    if (v.ok) return;
    const code =
      v.code === "reason_required"
        ? "reason_required"
        : v.code === "guard_failed"
          ? "guard_failed"
          : "invalid_transition";
    throw new HttpError(
      409,
      code,
      "The delivery cannot move to that state",
      `Allowed next states: ${v.allowed.join(", ") || "none"}`,
    );
  };
  const facts = (
    r: DeliveryRow,
    o: { actor: DeliveryActor; userId?: string; assigneeIsRider?: boolean; cashInReport?: boolean },
  ) => ({
    assigneeIsRider: o.assigneeIsRider,
    actorIsAssignee:
      o.actor === "rider" ? r.assigneeUserId !== null && r.assigneeUserId === o.userId : undefined,
    codDue: r.codAmountMinor !== null,
    codRecorded: r.codCollectedMinor !== null || o.cashInReport === true,
  });

  /** The events of a move, in the same transaction. Ids and small facts only; a handler reads the rows itself. */
  const emit = async (
    q: Queryable,
    shopId: string,
    d: DeliveryRow,
    from: DeliveryStatus | null,
  ): Promise<void> => {
    for (const type of deliveryEventsFor(from, d.status, d.method)) {
      await outbox.enqueue(q, {
        shopId,
        eventType: type,
        idempotencyKey: `${type}:${d.id}:${d.status}`,
        aggregateType: "delivery",
        aggregateId: d.id,
        threadKey: `order:${d.orderId}`,
        payload: {
          delivery_id: d.id,
          order_id: d.orderId,
          status: d.status,
          method: d.method,
          courier_key: d.courierKey,
          cod_due: d.codAmountMinor !== null,
          cod_collected_minor: d.codCollectedMinor,
          reason_code: d.failureReasonCode,
        },
      });
    }
  };
  const audit = (
    q: Queryable,
    shopId: string,
    actor: AuditActor,
    action: string,
    d: DeliveryRow,
    after: Record<string, unknown>,
    before: Record<string, unknown> | null,
    requestId?: string,
  ) =>
    writeAudit(q, {
      shopId,
      actor,
      action,
      entityType: "delivery",
      entityId: d.id,
      before,
      after,
      ...(requestId ? { requestId } : {}),
    });

  /** One move of a person (merchant or rider): load and lock, rules of phase 115, write, event, audit. */
  const personMove = (
    userId: string,
    shopId: string,
    rawId: string,
    rawBody: unknown,
    schema: {
      safeParse(
        v: unknown,
      ):
        | { success: true; data: { expectedVersion: number } & Record<string, unknown> }
        | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
    },
    to: DeliveryStatus,
    action: string,
    requestId: string | undefined,
    o: {
      write?: (
        b: Record<string, unknown>,
        r: DeliveryRow,
      ) => {
        assigneeUserId?: string;
        failureReasonCode?: DeliveryFailureReason;
        statusReason?: string;
      };
      precheck?: (
        q: Queryable,
        b: Record<string, unknown>,
        r: DeliveryRow,
      ) => Promise<{ assigneeIsRider?: boolean }>;
    } = {},
  ): Promise<DeliveryView> => {
    const b = schema.safeParse(rawBody);
    if (!b.success) return Promise.reject(invalid(b.error.issues));
    return person(userId, shopId, async (q) => {
      const actor = await actorOf(q, shopId, userId);
      const r = await load(q, shopId, rawId, b.data.expectedVersion);
      const extra = o.precheck ? await o.precheck(q, b.data, r) : {};
      const w = o.write ? o.write(b.data, r) : {};
      verdictOrThrow(
        checkDeliveryTransition({
          from: r.status,
          to,
          actor,
          method: r.method,
          facts: facts(r, { actor, userId, ...extra }),
          ...(w.failureReasonCode ? { reasonCode: w.failureReasonCode } : {}),
          ...(w.statusReason ? { reason: w.statusReason } : {}),
        }),
      );
      const updated = await repo.move(q, shopId, r.id, {
        version: r.version,
        from: r.status,
        to,
        ...w,
      });
      if (!updated) throw conflict();
      await emit(q, shopId, updated, r.status);
      await audit(
        q,
        shopId,
        userActor(userId),
        action,
        r,
        {
          status: to,
          version: updated.version,
          actor: actor,
          ...(w.failureReasonCode ? { reason_code: w.failureReasonCode } : {}),
        },
        { status: r.status, version: r.version },
        requestId,
      );
      return toDeliveryView(updated);
    });
  };

  const readOne = <T>(
    userId: string,
    shopId: string,
    fn: (q: Queryable) => Promise<T>,
  ): Promise<T> => person(userId, shopId, fn);

  const self: DeliveriesService = {
    open: (by, shopId, orderId, body, requestId) => {
      const b = openDeliverySchema.safeParse(body);
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      const input = b.data;
      const run = async (q: Queryable): Promise<{ delivery: DeliveryView; created: boolean }> => {
        const oid = orderIdSchema.safeParse(orderId);
        if (!oid.success) throw new HttpError(404, "order_not_found", "Order not found");
        const existing = await repo.findByKey(q, shopId, input.idempotencyKey);
        if (existing) {
          if (
            existing.orderId !== oid.data ||
            existing.method !== input.method ||
            existing.courierKey !== input.courierKey
          )
            throw new HttpError(
              409,
              "idempotency_conflict",
              "This key was already used for a different delivery",
            );
          return { delivery: toDeliveryView(existing), created: false };
        }
        if (
          input.method === "courier" &&
          input.courierKey !== null &&
          !courierKnown(input.courierKey)
        )
          throw new HttpError(422, "courier_unknown", "This courier cannot be used");
        const order = await repo.orderFacts(q, shopId, oid.data);
        if (!order) throw new HttpError(404, "order_not_found", "Order not found");
        if (order.status !== "confirmed" && order.status !== "fulfilling")
          throw new HttpError(409, "order_not_ready", "A delivery is opened for a confirmed order");
        if (await repo.activeForOrder(q, shopId, oid.data))
          throw new HttpError(
            409,
            "delivery_active_exists",
            "This order already has an active delivery",
          );
        const who: DeliveryActor = by.kind === "merchant" ? "merchant" : "system";
        verdictOrThrow(
          checkDeliveryTransition({
            from: null,
            to: "requested",
            actor: who,
            method: input.method,
          }),
        );
        const d = await repo.insert(q, shopId, {
          orderId: oid.data,
          method: input.method,
          courierKey: input.courierKey,
          requestedByType: who,
          currency: order.currency,
          codAmountMinor: order.codDueMinor,
          idempotencyKey: input.idempotencyKey,
        });
        await emit(q, shopId, d, null);
        await audit(
          q,
          shopId,
          by.kind === "merchant" ? userActor(by.userId) : { type: "system" },
          "delivery.open",
          d,
          {
            order_id: d.orderId,
            method: d.method,
            courier_key: d.courierKey,
            cod_due: d.codAmountMinor !== null,
          },
          null,
          requestId,
        );
        return { delivery: toDeliveryView(d), created: true };
      };
      return guard(() =>
        by.kind === "merchant" ? tx.inShopTx(by.userId, shopId, run) : tx.inJobTx(shopId, run),
      );
    },

    assign: (userId, shopId, deliveryId, body, requestId) =>
      personMove(
        userId,
        shopId,
        deliveryId,
        body,
        assignDeliverySchema,
        "assigned",
        "delivery.assign",
        requestId,
        {
          write: (b) => ({ assigneeUserId: b["assigneeUserId"] as string }),
          precheck: async (q, b) => ({
            assigneeIsRider: await repo.isActiveRider(q, shopId, b["assigneeUserId"] as string),
          }),
        },
      ),
    pickUp: (userId, shopId, deliveryId, body, requestId) =>
      personMove(
        userId,
        shopId,
        deliveryId,
        body,
        stepDeliverySchema,
        "picked_up",
        "delivery.pick_up",
        requestId,
      ),
    startTransit: (userId, shopId, deliveryId, body, requestId) =>
      personMove(
        userId,
        shopId,
        deliveryId,
        body,
        stepDeliverySchema,
        "in_transit",
        "delivery.start_transit",
        requestId,
      ),
    deliver: (userId, shopId, deliveryId, body, requestId) =>
      personMove(
        userId,
        shopId,
        deliveryId,
        body,
        stepDeliverySchema,
        "delivered",
        "delivery.deliver",
        requestId,
      ),
    fail: (userId, shopId, deliveryId, body, requestId) =>
      personMove(
        userId,
        shopId,
        deliveryId,
        body,
        failDeliverySchema,
        "failed",
        "delivery.fail",
        requestId,
        { write: (b) => ({ failureReasonCode: b["reasonCode"] as DeliveryFailureReason }) },
      ),
    returnBack: (userId, shopId, deliveryId, body, requestId) =>
      personMove(
        userId,
        shopId,
        deliveryId,
        body,
        stepDeliverySchema,
        "returned",
        "delivery.return",
        requestId,
      ),
    cancel: (userId, shopId, deliveryId, body, requestId) =>
      personMove(
        userId,
        shopId,
        deliveryId,
        body,
        cancelDeliverySchema,
        "cancelled",
        "delivery.cancel",
        requestId,
        { write: (b) => ({ statusReason: b["reason"] as string }) },
      ),

    recordCash: (userId, shopId, deliveryId, body, requestId) => {
      const b = recordCashSchema.safeParse(body);
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      return person(userId, shopId, async (q) => {
        const actor = await actorOf(q, shopId, userId);
        const r = await load(q, shopId, deliveryId, b.data.expectedVersion);
        if (actor === "rider" && r.assigneeUserId !== userId) throw forbidden();
        if (r.status !== "in_transit")
          throw new HttpError(
            409,
            "cash_not_recordable",
            "The cash is recorded while the goods are on the way",
          );
        if (r.codAmountMinor === null)
          throw new HttpError(409, "no_cod_due", "This delivery has no cash on delivery");
        if (r.codCollectedMinor !== null)
          throw new HttpError(409, "cash_already_recorded", "The cash was already recorded");
        const c = checkCodCollection(r.codAmountMinor, b.data.collectedMinor);
        if (!c.ok)
          throw new HttpError(
            c.code === "no_cod_due" ? 409 : 422,
            c.code,
            "The collected cash is not valid",
          );
        const updated = await repo.recordCash(q, shopId, r.id, {
          version: r.version,
          collectedMinor: b.data.collectedMinor,
        });
        if (!updated) throw conflict();
        await audit(
          q,
          shopId,
          userActor(userId),
          "delivery.record_cash",
          r,
          {
            due_minor: r.codAmountMinor,
            collected_minor: b.data.collectedMinor,
            short_minor: c.shortMinor,
            over_minor: c.overMinor,
            version: updated.version,
          },
          { version: r.version },
          requestId,
        );
        return {
          delivery: toDeliveryView(updated),
          cash: {
            dueMinor: r.codAmountMinor,
            collectedMinor: b.data.collectedMinor,
            matches: c.matches,
            shortMinor: c.shortMinor,
            overMinor: c.overMinor,
          },
        };
      });
    },

    settle: (userId, shopId, deliveryId, body, requestId) => {
      const b = stepDeliverySchema.safeParse(body);
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      return person(userId, shopId, async (q) => {
        if ((await actorOf(q, shopId, userId)) !== "merchant") throw forbidden();
        const r = await load(q, shopId, deliveryId, b.data.expectedVersion);
        if (!canSettleCod(r.status, r.codCollectedMinor ?? 0, r.codSettledAt !== null))
          throw new HttpError(
            409,
            "cash_rule",
            "Only a delivered delivery with recorded cash is settled, once",
          );
        const updated = await repo.settle(q, shopId, r.id, { version: r.version });
        if (!updated) throw conflict();
        await outbox.enqueue(q, {
          shopId,
          eventType: "delivery.cod_settled",
          idempotencyKey: `delivery.cod_settled:${r.id}`,
          aggregateType: "delivery",
          aggregateId: r.id,
          threadKey: `order:${r.orderId}`,
          payload: {
            delivery_id: r.id,
            order_id: r.orderId,
            cod_due_minor: r.codAmountMinor,
            cod_collected_minor: r.codCollectedMinor,
          },
        });
        await audit(
          q,
          shopId,
          userActor(userId),
          "delivery.settle",
          r,
          { collected_minor: r.codCollectedMinor, version: updated.version },
          { version: r.version },
          requestId,
        );
        return toDeliveryView(updated);
      });
    },

    courierReport: (shopId, deliveryId, body, requestId) => {
      const b = courierReportSchema.safeParse(body);
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      return guard(() =>
        tx.inJobTx(shopId, async (q) => {
          const r = await load(q, shopId, deliveryId);
          if (r.method !== "courier")
            throw new HttpError(
              409,
              "not_a_courier_delivery",
              "Only a courier delivery takes a courier's report",
            );
          if (r.status === b.data.to) return { delivery: toDeliveryView(r), applied: false };
          // Cash is taken from the report only for a delivery that carries cash on delivery and only with `delivered`; the amount is recorded as reported.
          const cash =
            b.data.to === "delivered" &&
            r.codAmountMinor !== null &&
            r.codCollectedMinor === null &&
            b.data.collectedMinor !== null
              ? b.data.collectedMinor
              : undefined;
          if (cash !== undefined && !checkCodCollection(r.codAmountMinor as number, cash).ok)
            throw new HttpError(422, "bad_amount", "The reported cash is not valid");
          const failure: DeliveryFailureReason | undefined =
            b.data.to === "failed" ? (b.data.failureReasonCode ?? "other") : undefined;
          const v = checkDeliveryTransition({
            from: r.status,
            to: b.data.to,
            actor: "system",
            method: "courier",
            facts: facts(r, { actor: "system", cashInReport: cash !== undefined }),
            ...(failure ? { reasonCode: failure } : {}),
          });
          // A late report that would move the delivery back, or sideways, changes nothing; a report the rules refuse for another reason is a 409.
          if (!v.ok && v.code === "invalid_transition")
            return { delivery: toDeliveryView(r), applied: false };
          verdictOrThrow(v);
          const updated = await repo.move(q, shopId, r.id, {
            version: r.version,
            from: r.status,
            to: b.data.to,
            ...(failure ? { failureReasonCode: failure } : {}),
            ...(cash !== undefined ? { codCollectedMinor: cash } : {}),
          });
          if (!updated) throw conflict();
          await emit(q, shopId, updated, r.status);
          await audit(
            q,
            shopId,
            { type: "system" },
            "delivery.courier_report",
            r,
            {
              status: b.data.to,
              version: updated.version,
              ...(cash !== undefined ? { collected_minor: cash } : {}),
            },
            { status: r.status, version: r.version },
            requestId,
          );
          return { delivery: toDeliveryView(updated), applied: true };
        }),
      );
    },

    get: (userId, shopId, deliveryId) =>
      readOne(userId, shopId, async (q) => {
        const id = deliveryIdSchema.safeParse(deliveryId);
        if (!id.success) throw notFound();
        const r = await repo.get(q, shopId, id.data, false);
        if (!r) throw notFound();
        return toDeliveryView(r);
      }),
    listForOrder: (userId, shopId, orderId) =>
      readOne(userId, shopId, async (q) => {
        const id = orderIdSchema.safeParse(orderId);
        if (!id.success) throw new HttpError(404, "order_not_found", "Order not found");
        return (await repo.listForOrder(q, shopId, id.data)).map(toDeliveryView);
      }),
    list: (userId, shopId, query) => {
      const b = listDeliveriesSchema.safeParse(query ?? {});
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      return readOne(userId, shopId, async (q) =>
        (await repo.list(q, shopId, { status: b.data.status, limit: b.data.limit })).map(
          toDeliveryView,
        ),
      );
    },
    history: (userId, shopId, deliveryId) =>
      readOne(userId, shopId, async (q) => {
        const id = deliveryIdSchema.safeParse(deliveryId);
        if (!id.success) throw notFound();
        if (!(await repo.get(q, shopId, id.data, false))) throw notFound();
        return (await repo.events(q, shopId, id.data)).map(toEventView);
      }),
  };
  return self;
}
