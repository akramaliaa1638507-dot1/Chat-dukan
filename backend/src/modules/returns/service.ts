import { checkReturnTransition, returnWindowOpen } from "@chatdukan/shared";
import type {
  RefundReason,
  RefundRequester,
  ReturnActor,
  ReturnOutcome,
  ReturnStatus,
  ReturnVerdict,
} from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { AuditActor } from "../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import type { ReturnItemRow, ReturnRow, ReturnsRepo } from "./repo.js";
import {
  approveReturnSchema,
  closeReturnSchema,
  openReturnSchema,
  orderIdSchema,
  receiveReturnSchema,
  rejectReturnSchema,
  returnIdSchema,
} from "./schemas.js";

/**
 * Phase 113 (old name 38, part 4): the RETURN SERVICE. No route yet (phase 114). Migration 48 adds the shop's return window (days). Each call is ONE
 * transaction: a shop transaction of the verified person for the merchant's calls, a job transaction (actor `system`) for the backend's, an agent transaction
 * (actor `ai`) for the AI. The rules are the pure code of phase 110 (`checkReturnTransition`, `returnWindowOpen`); migration 47 repeats the move table. What
 * only this service can establish: the order was completed and the window is open, the lines belong to the order, and no line comes back more often than it
 * was ordered across all returns of the order. The rules that matter most:
 *   - the AI may OPEN a request and nothing else: `approve`, `reject`, `receive` and `close` take no AI actor (a guard test reads this file);
 *   - closing a return moves no money and changes no stock: the merchant opens a refund on its own and adjusts stock by hand in inventory;
 *   - a return whose item never came is closed by the system after RETURN_ITEM_DEADLINE_DAYS (a proposal, not owner confirmed).
 */
export const RETURN_ITEM_DEADLINE_DAYS = 30;
/** The window of a shop without a settings row. Proposal, brief item 431 question 1. */
export const DEFAULT_RETURN_WINDOW_DAYS = 7;

export interface ReturnView {
  id: string;
  orderId: string;
  status: ReturnStatus;
  requestedBy: RefundRequester;
  reasonCode: RefundReason;
  outcome: ReturnOutcome | null;
  statusReason: string | null;
  decidedAt: string | null;
  receivedAt: string | null;
  closedAt: string | null;
  version: number;
  createdAt: string;
  items: ReturnItemRow[];
}
export type ReturnActorRef =
  | { kind: "merchant"; userId: string }
  | { kind: "system" }
  | { kind: "ai"; agentId: string; runId: string };
export type ReturnDecider = { kind: "merchant"; userId: string } | { kind: "system" };

export interface ReturnsService {
  /** Opens a request for a completed order inside the window. One open return per order. A repeated key answers with the request that exists. */
  open(
    by: ReturnActorRef,
    shopId: string,
    orderId: string,
    body: unknown,
    requestId?: string,
  ): Promise<{ return: ReturnView; created: boolean }>;
  get(userId: string, shopId: string, returnId: string): Promise<ReturnView>;
  listForOrder(userId: string, shopId: string, orderId: string): Promise<ReturnView[]>;
  approve(
    userId: string,
    shopId: string,
    returnId: string,
    body: unknown,
    requestId?: string,
  ): Promise<ReturnView>;
  reject(
    userId: string,
    shopId: string,
    returnId: string,
    body: unknown,
    requestId?: string,
  ): Promise<ReturnView>;
  /** The merchant has the item in hand. */
  receive(
    userId: string,
    shopId: string,
    returnId: string,
    body: unknown,
    requestId?: string,
  ): Promise<ReturnView>;
  /** Closes with an outcome. A received return: the merchant picks refund_requested, replacement_sent or no_remedy. An approved return: item_never_sent, by the merchant or the system. */
  close(
    by: ReturnDecider,
    shopId: string,
    returnId: string,
    body: unknown,
    requestId?: string,
  ): Promise<ReturnView>;
  /** System: closes the approved returns of one shop whose item did not come in time. Which shops to visit is the scheduler's job (later). */
  closeStale(shopId: string, limit?: number): Promise<{ closed: number }>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailableReturnsService: ReturnsService = unavailable<ReturnsService>();

const notFound = (): HttpError => new HttpError(404, "return_not_found", "Return not found");
const conflict = (): HttpError =>
  new HttpError(409, "version_conflict", "The return was changed by someone else; reload it");
const invalid = (issues: { path: PropertyKey[]; message: string }[]): HttpError =>
  new HttpError(
    422,
    "validation_error",
    "Validation failed",
    undefined,
    {},
    issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })),
  );

/** Refusals of the return triggers and constraints (migration 47) as clear answers. Anything else goes to the error handler. */
export function mapReturnDbError(err: unknown): unknown {
  const code =
    typeof err === "object" && err !== null ? (err as { code?: unknown }).code : undefined;
  switch (code) {
    case "42501":
    case "CD118":
    case "CD120":
      return new HttpError(403, "forbidden", "You may not change returns in this shop");
    case "CD113":
      return new HttpError(409, "return_not_allowed", "A return cannot be opened for this order");
    case "CD115":
      return new HttpError(409, "return_frozen", "This part of the return can no longer change");
    case "CD116":
    case "CD119":
      return new HttpError(409, "invalid_transition", "The return cannot move to that state");
    case "CD117":
      return conflict();
    case "CD121":
      return new HttpError(
        409,
        "reason_required",
        "A rejection needs a reason, and a closing needs the right outcome",
      );
    case "CD122":
      return new HttpError(409, "return_items_invalid", "The returned lines do not fit the order");
    case "23505":
      return new HttpError(
        409,
        "return_conflict",
        "This order already has an open return, or the key was used before",
      );
    case "23503":
    case "23514":
      return new HttpError(
        422,
        "validation_error",
        "The return does not meet the rules of the database",
      );
    default:
      return err;
  }
}

export const toReturnView = (r: ReturnRow, items: ReturnItemRow[]): ReturnView => ({
  id: r.id,
  orderId: r.orderId,
  status: r.status,
  requestedBy: r.requestedByType,
  reasonCode: r.reasonCode,
  outcome: r.outcome,
  statusReason: r.statusReason,
  decidedAt: r.decidedAt,
  receivedAt: r.receivedAt,
  closedAt: r.closedAt,
  version: r.version,
  createdAt: r.createdAt,
  items,
});

const DAY_MS = 86_400_000;

export function createReturnsService(deps: {
  tx: TxRunner;
  repo: ReturnsRepo;
  now?: () => Date;
}): ReturnsService {
  const { tx, repo } = deps;
  const now = deps.now ?? (() => new Date());

  const guard = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (err) {
      throw mapReturnDbError(err);
    }
  };
  const inTx = <T>(
    by: ReturnActorRef,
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
  const auditActor = (by: ReturnActorRef): AuditActor =>
    by.kind === "merchant"
      ? { type: "user", id: by.userId }
      : by.kind === "system"
        ? { type: "system" }
        : { type: "ai", id: by.agentId, agentRunId: by.runId };
  const actorOf = (by: ReturnActorRef): ReturnActor => by.kind;

  const load = async (
    q: Queryable,
    shopId: string,
    rawId: string,
    version?: number,
  ): Promise<ReturnRow> => {
    const id = returnIdSchema.safeParse(rawId);
    if (!id.success) throw notFound();
    const r = await repo.get(q, shopId, id.data, true);
    if (!r) throw notFound();
    if (version !== undefined && r.version !== version) throw conflict();
    return r;
  };
  const verdictOrThrow = (v: ReturnVerdict): Extract<ReturnVerdict, { ok: true }> => {
    if (v.ok) return v;
    const status = v.code === "reason_required" ? "reason_required" : "invalid_transition";
    throw new HttpError(
      409,
      status,
      "The return cannot move to that state",
      `Allowed next states: ${v.allowed.join(", ") || "none"}`,
    );
  };
  const move = async (
    q: Queryable,
    shopId: string,
    r: ReturnRow,
    to: ReturnStatus,
    reason: string | null,
    outcome: ReturnOutcome | null,
  ): Promise<ReturnRow> => {
    const updated = await repo.transition(q, shopId, r.id, {
      version: r.version,
      from: r.status,
      to,
      reason,
      outcome,
    });
    if (!updated) throw conflict();
    return updated;
  };
  const audit = (
    q: Queryable,
    shopId: string,
    by: ReturnActorRef,
    action: string,
    r: ReturnRow,
    after: Record<string, unknown>,
    before: Record<string, unknown> | null,
    requestId?: string,
  ) =>
    writeAudit(q, {
      shopId,
      actor: auditActor(by),
      action,
      entityType: "return",
      entityId: r.id,
      before,
      after,
      ...(requestId ? { requestId } : {}),
    });
  const view = async (q: Queryable, shopId: string, r: ReturnRow): Promise<ReturnView> =>
    toReturnView(r, await repo.items(q, shopId, r.id));

  return {
    open: (by, shopId, orderId, body, requestId) => {
      const b = openReturnSchema.safeParse(body);
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      const input = b.data;
      return inTx(by, shopId, async (q) => {
        const oid = orderIdSchema.safeParse(orderId);
        if (!oid.success) throw new HttpError(404, "order_not_found", "Order not found");
        const existing = await repo.findByKey(q, shopId, input.idempotencyKey);
        if (existing) {
          const items = await repo.items(q, shopId, existing.id);
          const same =
            existing.orderId === oid.data &&
            existing.reasonCode === input.reasonCode &&
            items.length === input.items.length &&
            input.items.every((i) =>
              items.some((x) => x.orderItemId === i.orderItemId && x.quantity === i.quantity),
            );
          if (!same)
            throw new HttpError(
              409,
              "idempotency_conflict",
              "This key was already used for a different return",
            );
          return { return: toReturnView(existing, items), created: false };
        }
        const order = await repo.order(q, shopId, oid.data);
        if (!order) throw new HttpError(404, "order_not_found", "Order not found");
        if (order.status !== "completed")
          throw new HttpError(
            409,
            "order_not_completed",
            "Only a completed order can have a return",
          );
        const days = (await repo.windowDays(q, shopId)) ?? DEFAULT_RETURN_WINDOW_DAYS;
        if (days <= 0) throw new HttpError(409, "returns_off", "This shop takes no returns");
        const open = returnWindowOpen(
          order.completedAt === null ? null : new Date(order.completedAt),
          now(),
          days,
        );
        if (!open)
          throw new HttpError(
            409,
            "return_window_closed",
            "The return window of this order has closed",
          );
        if (await repo.hasOpenReturn(q, shopId, order.id))
          throw new HttpError(409, "return_exists", "This order already has an open return");
        // The lines: every line is a line of this order, and across all returns of the order no line comes back more often than it was ordered.
        const lines = new Map(
          (await repo.orderItems(q, shopId, order.id)).map((l) => [l.id, l.quantity] as const),
        );
        const claimed = await repo.claimedQuantities(q, shopId, order.id);
        for (const item of input.items) {
          const ordered = lines.get(item.orderItemId);
          if (ordered === undefined)
            throw new HttpError(
              422,
              "return_items_invalid",
              "A returned line is not a line of this order",
            );
          if (item.quantity + (claimed.get(item.orderItemId) ?? 0) > ordered)
            throw new HttpError(
              409,
              "return_items_invalid",
              "More of a line would come back than was ordered",
            );
        }
        verdictOrThrow(
          checkReturnTransition({
            from: null,
            to: "requested",
            actor: actorOf(by),
            windowOpen: open,
          }),
        );
        const ret = await repo.insert(q, shopId, {
          orderId: order.id,
          requestedByType: actorOf(by),
          reasonCode: input.reasonCode,
          idempotencyKey: input.idempotencyKey,
        });
        for (const item of input.items) await repo.insertItem(q, shopId, ret.id, item);
        await audit(
          q,
          shopId,
          by,
          "return.open",
          ret,
          {
            order_id: order.id,
            reason_code: ret.reasonCode,
            requested_by: ret.requestedByType,
            lines: input.items.length,
          },
          null,
          requestId,
        );
        return {
          return: toReturnView(
            ret,
            input.items.map((i) => ({ orderItemId: i.orderItemId, quantity: i.quantity })),
          ),
          created: true,
        };
      });
    },

    get: (userId, shopId, returnId) =>
      guard(() =>
        tx.inShopTx(userId, shopId, async (q) => {
          const id = returnIdSchema.safeParse(returnId);
          if (!id.success) throw notFound();
          const r = await repo.get(q, shopId, id.data, false);
          if (!r) throw notFound();
          return view(q, shopId, r);
        }),
      ),

    listForOrder: (userId, shopId, orderId) =>
      guard(() =>
        tx.inShopTx(userId, shopId, async (q) => {
          const id = orderIdSchema.safeParse(orderId);
          if (!id.success) throw new HttpError(404, "order_not_found", "Order not found");
          const rows = await repo.listByOrder(q, shopId, id.data);
          return Promise.all(rows.map((r) => view(q, shopId, r)));
        }),
      ),

    approve: (userId, shopId, returnId, body, requestId) => {
      const b = approveReturnSchema.safeParse(body);
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      const by: ReturnActorRef = { kind: "merchant", userId };
      return inTx(by, shopId, async (q) => {
        const r = await load(q, shopId, returnId, b.data.expectedVersion);
        verdictOrThrow(
          checkReturnTransition({ from: r.status, to: "approved", actor: "merchant" }),
        );
        const updated = await move(q, shopId, r, "approved", null, null);
        await audit(
          q,
          shopId,
          by,
          "return.approve",
          r,
          { status: "approved", version: updated.version },
          { status: r.status, version: r.version },
          requestId,
        );
        return view(q, shopId, updated);
      });
    },

    reject: (userId, shopId, returnId, body, requestId) => {
      const b = rejectReturnSchema.safeParse(body);
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      const by: ReturnActorRef = { kind: "merchant", userId };
      return inTx(by, shopId, async (q) => {
        const r = await load(q, shopId, returnId, b.data.expectedVersion);
        verdictOrThrow(
          checkReturnTransition({
            from: r.status,
            to: "rejected",
            actor: "merchant",
            reason: b.data.reason,
          }),
        );
        const updated = await move(q, shopId, r, "rejected", b.data.reason, null);
        await audit(
          q,
          shopId,
          by,
          "return.reject",
          r,
          { status: "rejected", version: updated.version },
          { status: r.status, version: r.version },
          requestId,
        );
        return view(q, shopId, updated);
      });
    },

    receive: (userId, shopId, returnId, body, requestId) => {
      const b = receiveReturnSchema.safeParse(body);
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      const by: ReturnActorRef = { kind: "merchant", userId };
      return inTx(by, shopId, async (q) => {
        const r = await load(q, shopId, returnId, b.data.expectedVersion);
        verdictOrThrow(
          checkReturnTransition({ from: r.status, to: "received", actor: "merchant" }),
        );
        const updated = await move(q, shopId, r, "received", null, null);
        await audit(
          q,
          shopId,
          by,
          "return.receive",
          r,
          { status: "received", version: updated.version },
          { status: r.status, version: r.version },
          requestId,
        );
        return view(q, shopId, updated);
      });
    },

    close: (by, shopId, returnId, body, requestId) => {
      const b = closeReturnSchema.safeParse(body);
      if (!b.success) return Promise.reject(invalid(b.error.issues));
      return inTx(by, shopId, async (q) => {
        const r = await load(q, shopId, returnId, b.data.expectedVersion);
        verdictOrThrow(
          checkReturnTransition({
            from: r.status,
            to: "closed",
            actor: actorOf(by),
            outcome: b.data.outcome,
          }),
        );
        const updated = await move(q, shopId, r, "closed", null, b.data.outcome);
        await audit(
          q,
          shopId,
          by,
          "return.close",
          r,
          { status: "closed", outcome: b.data.outcome, version: updated.version },
          { status: r.status, version: r.version },
          requestId,
        );
        return view(q, shopId, updated);
      });
    },

    closeStale: (shopId, limit = 50) => {
      const by: ReturnActorRef = { kind: "system" };
      return inTx(by, shopId, async (q) => {
        const due = await repo.staleApproved(
          q,
          shopId,
          new Date(now().getTime() - RETURN_ITEM_DEADLINE_DAYS * DAY_MS),
          Math.max(1, Math.min(limit, 200)),
        );
        let closed = 0;
        for (const r of due) {
          if (
            !checkReturnTransition({
              from: r.status,
              to: "closed",
              actor: "system",
              outcome: "item_never_sent",
            }).ok
          )
            continue;
          const updated = await repo.transition(q, shopId, r.id, {
            version: r.version,
            from: r.status,
            to: "closed",
            reason: null,
            outcome: "item_never_sent",
          });
          if (!updated) continue;
          await audit(
            q,
            shopId,
            by,
            "return.close",
            r,
            { status: "closed", outcome: "item_never_sent", version: updated.version },
            { status: r.status, version: r.version },
          );
          closed += 1;
        }
        return { closed };
      });
    },
  };
}
