import { checkTransition } from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import type { StockOps } from "../inventory/stock.js";
import type { OrdersRepo } from "./repo.js";
import { mapOrderDbError } from "./service.js";

/**
 * Phase 119 (old name 39, part 3c): the REACTION of an order to its delivery. Called by the worker when a `delivery.*` event arrives (modules/deliveries/events.ts),
 * never by a route and never by the AI. Each call is one job transaction, safe to repeat, and silent when the order is not in the state it expects (an order
 * that was cancelled meanwhile is left alone). It never reads a delivery or a courier: the handler passes the order id from the event.
 *   - `startFulfilling`: `confirmed` -> `fulfilling` (the goods left the shop: an own rider picked them up, or a courier took the booking).
 *   - `commitDelivered`: the goods reached the customer; the live stock holds of the order become a sale, once.
 *   - `completeIfPaid`: `fulfilling` -> `completed` once a payment of the order is confirmed. A cash on delivery order waits for the merchant's settlement.
 * A failed or a returned delivery changes nothing here: the order stays `fulfilling` and the merchant decides (a new delivery, or cancel the order).
 */
export interface FulfilmentService {
  startFulfilling(shopId: string, orderId: string, requestId?: string): Promise<{ moved: boolean }>;
  commitDelivered(
    shopId: string,
    orderId: string,
    requestId?: string,
  ): Promise<{ committed: boolean }>;
  completeIfPaid(
    shopId: string,
    orderId: string,
    requestId?: string,
  ): Promise<{ completed: boolean; reason?: "not_fulfilling" | "not_paid" }>;
}

/** Has a payment of this order been confirmed (and not fully given back)? The order has one live payment for its full total. */
export type OrderPaidCheck = (q: Queryable, shopId: string, orderId: string) => Promise<boolean>;
export { pgOrderPaid } from "./repo.js";

export function createFulfilmentService(deps: {
  tx: TxRunner;
  repo: OrdersRepo;
  stock: StockOps;
  paid: OrderPaidCheck;
}): FulfilmentService {
  const { tx, repo, stock, paid } = deps;
  const run = async <T>(shopId: string, fn: (q: Queryable) => Promise<T>): Promise<T> => {
    try {
      return await tx.inJobTx(shopId, fn);
    } catch (err) {
      throw mapOrderDbError(err);
    }
  };
  const lock = async (q: Queryable, shopId: string, orderId: string) => {
    const o = await repo.get(q, shopId, orderId, true);
    if (!o) throw new HttpError(404, "order_not_found", "Order not found");
    return o;
  };
  const move = async (
    q: Queryable,
    shopId: string,
    o: { id: string; version: number; status: string },
    to: "fulfilling" | "completed",
    action: string,
    requestId?: string,
  ): Promise<void> => {
    const v = checkTransition({ from: o.status as never, to, actor: "system" });
    if (!v.ok) throw new HttpError(409, v.code, "The order cannot move to that state");
    const updated = await repo.transition(q, shopId, o.id, {
      version: o.version,
      from: o.status,
      to,
      cancelReason: null,
    });
    if (!updated)
      throw new HttpError(409, "version_conflict", "The order was changed by someone else");
    await writeAudit(q, {
      shopId,
      actor: { type: "system" },
      action,
      entityType: "order",
      entityId: o.id,
      before: { status: o.status, version: o.version },
      after: { status: to, version: updated.version },
      ...(requestId ? { requestId } : {}),
    });
  };

  return {
    startFulfilling: (shopId, orderId, requestId) =>
      run(shopId, async (q) => {
        const o = await lock(q, shopId, orderId);
        if (o.status !== "confirmed") return { moved: false };
        await move(q, shopId, o, "fulfilling", "order.fulfilling", requestId);
        return { moved: true };
      }),
    commitDelivered: (shopId, orderId, requestId) =>
      run(shopId, async (q) => {
        const o = await lock(q, shopId, orderId);
        // Only an order that is on its way is sold. A cancelled order has no live hold left, and a completed one was committed already.
        if (o.status !== "fulfilling") return { committed: false };
        const rows = await stock.commit(q, shopId, { orderId: o.id, actor: { source: "system" } });
        if (rows.length > 0)
          await writeAudit(q, {
            shopId,
            actor: { type: "system" },
            action: "order.stock_committed",
            entityType: "order",
            entityId: o.id,
            before: null,
            after: { lines: rows.length },
            ...(requestId ? { requestId } : {}),
          });
        return { committed: rows.length > 0 };
      }),
    completeIfPaid: (shopId, orderId, requestId) =>
      run(shopId, async (q) => {
        const o = await lock(q, shopId, orderId);
        if (o.status !== "fulfilling")
          return { completed: false, reason: "not_fulfilling" as const };
        if (!(await paid(q, shopId, o.id)))
          return { completed: false, reason: "not_paid" as const };
        await move(q, shopId, o, "completed", "order.complete", requestId);
        return { completed: true };
      }),
  };
}
