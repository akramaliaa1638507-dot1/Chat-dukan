import {
  checkTransition,
  confirmationPath,
  isOrderStatus,
  priceOrder,
  pricesChanged,
} from "@chatdukan/shared";
import type { OrderActor, OrderStatus } from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { AuditActor } from "../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../db/pool.js";
import type { Outbox } from "../../jobs/outbox.js";
import { HttpError } from "../../problem.js";
import { NotSellableError, ReservationConflictError, StockShortError } from "../inventory/stock.js";
import type { StockOps } from "../inventory/stock.js";
import type { OrderItemRow, OrderRow, OrdersRepo } from "./repo.js";
import { mapOrderDbError, toView } from "./service.js";
import type { OrderView } from "./service.js";
import { z } from "zod";

/**
 * Phase 101 (old name 35, part 2): the ACCEPTANCE of an order. Confirmation by the customer, approval by the merchant, cancellation, in ONE transaction
 * each: re-check the prices, hold the stock (only when the order becomes `accepted`), change the status (the trigger of migration 45 checks the move
 * again), write the outbox event and the audit row. If any step fails nothing stays, stock included. The customer and the system act through a JOB
 * transaction (actor `system`), the merchant through a SHOP transaction as the verified person (the database checks `orders.approve`).
 */
export const ORDER_HOLD_HOURS = 24;

export type OrderActorRef =
  { kind: "merchant"; userId: string } | { kind: "customer" } | { kind: "system" };

export interface AcceptanceResult {
  order: OrderView;
  /** The stock lines held by this call (empty when the order went to the merchant or was cancelled). */ heldLines: number;
}

export interface OrderAcceptanceService {
  /** The customer said yes to the summary. awaiting_confirmation -> accepted (auto mode, within the limit) or awaiting_approval. */
  confirm(
    shopId: string,
    orderId: string,
    body: unknown,
    requestId?: string,
  ): Promise<AcceptanceResult>;
  /** The merchant approves. awaiting_approval -> accepted, holds the stock. */
  approve(
    userId: string,
    shopId: string,
    orderId: string,
    body: unknown,
    requestId?: string,
  ): Promise<AcceptanceResult>;
  /** Cancels from any state that has a way to `cancelled`; gives the stock back when it was held. Needs a reason. */
  cancel(
    by: OrderActorRef,
    shopId: string,
    orderId: string,
    body: unknown,
    requestId?: string,
  ): Promise<AcceptanceResult>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailableOrderAcceptanceService: OrderAcceptanceService =
  unavailable<OrderAcceptanceService>();

const confirmSchema = z.object({ expectedVersion: z.number().int().min(1) }).strict();
const cancelSchema = z
  .object({ expectedVersion: z.number().int().min(1), reason: z.string().trim().min(1).max(500) })
  .strict();
const idSchema = z.string().uuid();

const notFound = (): HttpError => new HttpError(404, "order_not_found", "Order not found");
const conflict = (): HttpError =>
  new HttpError(409, "version_conflict", "The order was changed by someone else; reload it");
const invalid = (issues: { path: PropertyKey[]; message: string }[]): HttpError =>
  new HttpError(
    422,
    "validation_error",
    "Validation failed",
    undefined,
    {},
    issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })),
  );

/** The refusals of the stock module as clear answers. */
function mapStockError(err: unknown): unknown {
  if (err instanceof StockShortError) {
    return new HttpError(
      409,
      "out_of_stock",
      "Not enough stock for this order",
      undefined,
      {},
      err.shortages.map((s) => ({
        path: s.variant_id,
        message: `requested ${s.requested}, available ${s.available}`,
      })),
    );
  }
  if (err instanceof NotSellableError)
    return new HttpError(
      409,
      "not_sellable",
      "An item of this order is no longer sold",
      undefined,
      {},
      [{ path: err.variantId, message: "not_sellable" }],
    );
  if (err instanceof ReservationConflictError)
    return new HttpError(
      409,
      "reservation_conflict",
      "The order already holds a different quantity",
      undefined,
      {},
      [{ path: err.variantId, message: "reservation_conflict" }],
    );
  return err;
}

export function createOrderAcceptanceService(deps: {
  tx: TxRunner;
  repo: OrdersRepo;
  stock: StockOps;
  outbox: Outbox;
  now?: () => Date;
}): OrderAcceptanceService {
  const { tx, repo, stock, outbox } = deps;
  const now = deps.now ?? (() => new Date());

  const guard = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (err) {
      throw mapOrderDbError(mapStockError(err));
    }
  };
  const inTx = <T>(
    by: OrderActorRef,
    shopId: string,
    fn: (q: Queryable) => Promise<T>,
  ): Promise<T> =>
    guard(() =>
      by.kind === "merchant" ? tx.inShopTx(by.userId, shopId, fn) : tx.inJobTx(shopId, fn),
    );

  const load = async (
    q: Queryable,
    shopId: string,
    rawId: string,
    version: number,
  ): Promise<{ order: OrderRow; items: OrderItemRow[]; status: OrderStatus }> => {
    const id = idSchema.safeParse(rawId);
    if (!id.success) throw notFound();
    const order = await repo.get(q, shopId, id.data, true);
    if (!order) throw notFound();
    if (!isOrderStatus(order.status))
      throw new HttpError(409, "invalid_transition", "The order is in an unknown state");
    if (order.version !== version) throw conflict();
    return { order, items: await repo.items(q, shopId, order.id), status: order.status };
  };

  /** The prices of today must be the prices the customer saw: otherwise nothing is held and the caller is told. */
  const checkPrices = async (
    q: Queryable,
    shopId: string,
    order: OrderRow,
    items: readonly OrderItemRow[],
  ) => {
    const lines = items.flatMap((i) =>
      i.variantId === null ? [] : [{ variantId: i.variantId, quantity: i.quantity }],
    );
    const catalog = await repo.variants(
      q,
      shopId,
      lines.map((l) => l.variantId),
    );
    const priced = priceOrder(lines, catalog, {
      discountMinor: order.discountMinor,
      deliveryFeeMinor: order.deliveryFeeMinor,
      taxMinor: order.taxMinor,
    });
    if (!priced.ok)
      throw new HttpError(
        409,
        "not_sellable",
        "An item of this order is no longer sold",
        undefined,
        {},
        priced.issues.map((i) => ({ path: i.variantId ?? "order", message: i.code })),
      );
    const before = items.flatMap((i) =>
      i.variantId === null
        ? []
        : [{ variantId: i.variantId, unitPriceMinor: i.unitPriceMinor, quantity: i.quantity }],
    );
    if (pricesChanged({ lines: before, totalMinor: order.totalMinor }, priced)) {
      throw new HttpError(
        409,
        "price_changed",
        "A price changed since the customer saw this order; send it to the customer again",
      );
    }
    return lines;
  };

  const finish = async (
    q: Queryable,
    shopId: string,
    from: OrderRow,
    to: OrderStatus,
    o: { actor: AuditActor; heldLines: number; reason: string | null; requestId?: string },
  ): Promise<AcceptanceResult> => {
    const updated = await repo.transition(q, shopId, from.id, {
      version: from.version,
      from: from.status,
      to,
      cancelReason: o.reason,
    });
    if (!updated) throw conflict();
    // The event says what happened, with ids and small facts only; a handler reads the order itself.
    await outbox.enqueue(q, {
      shopId,
      eventType: `order.${to}`,
      idempotencyKey: `order.${to}:${updated.id}`,
      aggregateType: "order",
      aggregateId: updated.id,
      threadKey: `order:${updated.id}`,
      payload: {
        order_id: updated.id,
        order_number: updated.orderNumber,
        status: to,
        total_minor: updated.totalMinor,
        held_lines: o.heldLines,
      },
    });
    await writeAudit(q, {
      shopId,
      actor: o.actor,
      action: `order.${to}`,
      entityType: "order",
      entityId: updated.id,
      before: { status: from.status, version: from.version },
      after: {
        status: to,
        version: updated.version,
        total_minor: updated.totalMinor,
        held_lines: o.heldLines,
      },
      ...(o.requestId ? { requestId: o.requestId } : {}),
    });
    return {
      order: toView(updated, await repo.items(q, shopId, updated.id)),
      heldLines: o.heldLines,
    };
  };

  const hold = async (
    q: Queryable,
    shopId: string,
    order: OrderRow,
    lines: { variantId: string; quantity: number }[],
    source: "user" | "system",
    userId?: string,
  ): Promise<number> => {
    if (lines.length === 0) return 0;
    const expiresAt = new Date(now().getTime() + ORDER_HOLD_HOURS * 3_600_000);
    await stock.reserve(q, shopId, {
      orderId: order.id,
      lines,
      expiresAt,
      actor: { source, ...(userId ? { userId } : {}) },
    });
    return lines.length;
  };

  const verdict = (
    from: OrderStatus,
    to: OrderStatus,
    actor: OrderActor,
    extra: {
      mode?: "auto" | "approval";
      totalMinor?: number;
      autoLimitMinor?: number | null;
      reason?: string;
    } = {},
  ): void => {
    const v = checkTransition({ from, to, actor, ...extra });
    if (!v.ok) {
      throw new HttpError(
        409,
        v.code === "reason_required" ? "reason_required" : "invalid_transition",
        "The order cannot move to that state",
        `Allowed next states: ${v.allowed.join(", ") || "none"}`,
      );
    }
  };

  return {
    confirm: (shopId, orderId, body, requestId) => {
      const b = confirmSchema.safeParse(body);
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      return inTx({ kind: "customer" }, shopId, async (q) => {
        const { order, items, status } = await load(q, shopId, orderId, b.data.expectedVersion);
        if (status !== "awaiting_confirmation") verdict(status, "accepted", "customer");
        const settings = await repo.settings(q, shopId);
        if (!settings) throw notFound();
        const lines = await checkPrices(q, shopId, order, items);
        const to = confirmationPath(settings.orderMode, order.totalMinor, settings.autoLimitMinor);
        verdict("awaiting_confirmation", to, "customer", {
          mode: settings.orderMode === "automatic" ? "auto" : "approval",
          totalMinor: order.totalMinor,
          autoLimitMinor: settings.autoLimitMinor,
        });
        const held = to === "accepted" ? await hold(q, shopId, order, lines, "system") : 0;
        return finish(q, shopId, order, to, {
          actor: { type: "system" },
          heldLines: held,
          reason: null,
          ...(requestId ? { requestId } : {}),
        });
      });
    },

    approve: (userId, shopId, orderId, body, requestId) => {
      const b = confirmSchema.safeParse(body);
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      return inTx({ kind: "merchant", userId }, shopId, async (q) => {
        const { order, items, status } = await load(q, shopId, orderId, b.data.expectedVersion);
        verdict(status, "accepted", "merchant");
        const lines = await checkPrices(q, shopId, order, items);
        const held = await hold(q, shopId, order, lines, "user", userId);
        return finish(q, shopId, order, "accepted", {
          actor: { type: "user", id: userId },
          heldLines: held,
          reason: null,
          ...(requestId ? { requestId } : {}),
        });
      });
    },

    cancel: (by, shopId, orderId, body, requestId) => {
      const b = cancelSchema.safeParse(body);
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      return inTx(by, shopId, async (q) => {
        const { order, status } = await load(q, shopId, orderId, b.data.expectedVersion);
        verdict(status, "cancelled", by.kind === "merchant" ? "merchant" : by.kind, {
          reason: b.data.reason,
        });
        // Gives the held stock back; holds that are not live any more are left alone by the stock module.
        if (status === "accepted" || status === "confirmed" || status === "fulfilling") {
          await stock.release(q, shopId, {
            orderId: order.id,
            reason: "order_cancelled",
            actor: {
              source: by.kind === "merchant" ? "user" : "system",
              ...(by.kind === "merchant" ? { userId: by.userId } : {}),
            },
          });
        }
        return finish(q, shopId, order, "cancelled", {
          actor: by.kind === "merchant" ? { type: "user", id: by.userId } : { type: "system" },
          heldLines: 0,
          reason: b.data.reason,
          ...(requestId ? { requestId } : {}),
        });
      });
    },
  };
}
