import type { MovementReason, MovementSource } from "@chatdukan/shared";
import type { Queryable } from "../../db/pool.js";
import type { DriftRow, InventoryRepo, ReservationRow, ReservationStatus } from "./repo.js";

/**
 * The stock operations other modules call INSIDE their own transaction (the order service in phase 35, the expiry job in
 * phase 18, dispatch in phase 39). They never open a transaction themselves: the order row, the reservation, the level and the
 * ledger row must commit or roll back together (docs/02 sections 9 and 10).
 *
 * How exactness is reached (docs/01 section 27):
 *  - Taking stock is ONE conditional UPDATE per variant (`where on_hand - reserved >= qty`). Two orders for the last unit
 *    cannot both win, because the second UPDATE waits for the first row lock and then sees the new numbers.
 *  - A reservation leaves `active` with `UPDATE ... WHERE status = 'active'`. Only the caller whose UPDATE touched a row moves the
 *    level, so release, expiry and sale each happen once, however many workers race.
 *  - Lines are always handled in variant id order, so two orders with the same items never wait for each other in a circle.
 *  - Every level change writes its ledger row with a key (`reserve:{id}`, `release:{id}`, `expire:{id}`, `sale:{id}`).
 */

export interface StockActor {
  source: MovementSource;
  /** The signed-in person, when there is one. */
  userId?: string;
}

export interface ReserveLine {
  variantId: string;
  quantity: number;
}

export interface Shortage {
  variant_id: string;
  requested: number;
  available: number;
}

/**
 * Not enough stock for at least one line. The caller MUST let its transaction roll back: lines handled before the short one
 * have already changed rows inside that transaction. `shortages` lists every short line (all lines are tried first).
 */
export class StockShortError extends Error {
  constructor(readonly shortages: Shortage[]) {
    super("not enough stock");
    this.name = "StockShortError";
  }
}

/** The variant cannot be sold: unknown, archived, or its product is a draft or archived. */
export class NotSellableError extends Error {
  constructor(readonly variantId: string) {
    super("variant is not available for sale");
    this.name = "NotSellableError";
  }
}

/** The order already holds a different quantity of this variant. A new quantity is a release followed by a new reservation. */
export class ReservationConflictError extends Error {
  constructor(readonly variantId: string) {
    super("this order already holds a different quantity of this variant");
    this.name = "ReservationConflictError";
  }
}

/** A rule that must always hold did not. Never expected; the caller's transaction must roll back. */
export class StockInvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StockInvariantError";
  }
}

export interface ReserveInput {
  orderId: string;
  lines: ReserveLine[];
  /** When the hold ends by itself. Null means no timer. */
  expiresAt: Date | null;
  actor: StockActor;
}

export interface StockOps {
  /** Holds stock for an order. The same call repeated for the same order returns the same reservations and changes nothing. */
  reserve(q: Queryable, shopId: string, input: ReserveInput): Promise<ReservationRow[]>;
  /** Gives back every live hold of an order (cancel). Holds that are no longer live are left alone. */
  release(
    q: Queryable,
    shopId: string,
    input: { orderId: string; reason: string; actor: StockActor },
  ): Promise<ReservationRow[]>;
  /** Turns every live hold of an order into a sale: on_hand goes down, once (dispatch or delivery). */
  commit(
    q: Queryable,
    shopId: string,
    input: { orderId: string; actor: StockActor },
  ): Promise<ReservationRow[]>;
  /** Gives back holds whose timer ran out. Safe to run from several workers at once. Returns what it expired. */
  expireDue(
    q: Queryable,
    shopId: string,
    input: { now: Date; limit: number },
  ): Promise<ReservationRow[]>;
  /** Levels that disagree with the ledger or the live holds (nightly check, phase 18). */
  findDrift(q: Queryable, shopId: string, limit?: number): Promise<DriftRow[]>;
}

const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;

export function createStockOps(repo: InventoryRepo): StockOps {
  /** Gives one live hold back (released or expired). Returns the row only when THIS call ended the hold. */
  async function giveBack(
    q: Queryable,
    shopId: string,
    r: ReservationRow,
    to: "released" | "expired",
    reason: string,
    actor: StockActor,
  ): Promise<ReservationRow | null> {
    const text = reason.slice(0, 100); // the database column is 100 characters
    const done = await repo.finishReservation(q, shopId, r.id, to, text);
    if (!done) return null; // somebody else ended it first: the level was already moved by them
    const level = await repo.releaseLevel(q, shopId, r.variant_id, r.quantity);
    if (!level) throw new StockInvariantError("reserved stock is lower than a live reservation");
    const reason2: MovementReason = to === "released" ? "release" : "expire";
    await repo.insertMovement(q, shopId, {
      variantId: r.variant_id,
      reason: reason2,
      deltaOnHand: 0,
      deltaReserved: -r.quantity,
      onHandAfter: level.on_hand,
      reservedAfter: level.reserved,
      orderId: r.order_id,
      reservationId: r.id,
      source: actor.source,
      ...(actor.userId ? { actorId: actor.userId } : {}),
      note: text,
      idempotencyKey: `${reason2}:${r.id}`,
    });
    return done;
  }

  return {
    async reserve(q, shopId, input) {
      if (input.lines.length === 0)
        throw new StockInvariantError("a reservation needs at least one line");
      // One line per variant, in a fixed order (see the note at the top).
      const merged = new Map<string, number>();
      for (const l of input.lines) {
        if (!(l.quantity > 0)) throw new StockInvariantError("quantity must be above zero");
        merged.set(l.variantId, round4((merged.get(l.variantId) ?? 0) + l.quantity));
      }
      const lines = [...merged.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

      const result: ReservationRow[] = [];
      const shortages: Shortage[] = [];
      for (const [variantId, quantity] of lines) {
        const existing = await repo.findActiveReservation(q, shopId, input.orderId, variantId);
        if (existing) {
          if (existing.quantity !== quantity) throw new ReservationConflictError(variantId);
          result.push(existing); // a retry of the same request: nothing changes
          continue;
        }
        const info = await repo.variantInfo(q, shopId, variantId);
        if (!info || info.variant_status !== "active" || info.product_status !== "active")
          throw new NotSellableError(variantId);

        const level = await repo.reserveLevel(q, shopId, variantId, quantity);
        if (!level) {
          const now = await repo.getLevel(q, shopId, variantId);
          shortages.push({
            variant_id: variantId,
            requested: quantity,
            available: now ? Math.max(0, now.available) : 0,
          });
          continue;
        }
        const reservation = await repo.insertReservation(q, shopId, {
          variantId,
          orderId: input.orderId,
          quantity,
          expiresAt: input.expiresAt,
        });
        await repo.insertMovement(q, shopId, {
          variantId,
          reason: "reserve",
          deltaOnHand: 0,
          deltaReserved: quantity,
          onHandAfter: level.on_hand,
          reservedAfter: level.reserved,
          orderId: input.orderId,
          reservationId: reservation.id,
          source: input.actor.source,
          ...(input.actor.userId ? { actorId: input.actor.userId } : {}),
          idempotencyKey: `reserve:${reservation.id}`,
        });
        result.push(reservation);
      }
      if (shortages.length > 0) throw new StockShortError(shortages);
      return result;
    },

    async release(q, shopId, input) {
      const live = await repo.lockActiveForOrder(q, shopId, input.orderId);
      const done: ReservationRow[] = [];
      for (const r of live) {
        const row = await giveBack(q, shopId, r, "released", input.reason, input.actor);
        if (row) done.push(row);
      }
      return done;
    },

    async commit(q, shopId, input) {
      const live = await repo.lockActiveForOrder(q, shopId, input.orderId);
      const done: ReservationRow[] = [];
      for (const r of live) {
        const row = await repo.finishReservation(q, shopId, r.id, "committed", null);
        if (!row) continue; // ended by somebody else in the meantime
        const level = await repo.commitLevel(q, shopId, r.variant_id, r.quantity);
        if (!level) throw new StockInvariantError("stock is lower than a live reservation");
        await repo.insertMovement(q, shopId, {
          variantId: r.variant_id,
          reason: "sale",
          deltaOnHand: -r.quantity,
          deltaReserved: -r.quantity,
          onHandAfter: level.on_hand,
          reservedAfter: level.reserved,
          orderId: r.order_id,
          reservationId: r.id,
          source: input.actor.source,
          ...(input.actor.userId ? { actorId: input.actor.userId } : {}),
          idempotencyKey: `sale:${r.id}`,
        });
        done.push(row);
      }
      return done;
    },

    async expireDue(q, shopId, input) {
      const due = await repo.lockDueReservations(q, shopId, input.now, input.limit);
      const done: ReservationRow[] = [];
      for (const r of due) {
        const row = await giveBack(q, shopId, r, "expired", "hold time ended", {
          source: "system",
        });
        if (row) done.push(row);
      }
      return done;
    },

    findDrift: (q, shopId, limit = 100) => repo.findDrift(q, shopId, limit),
  };
}

export type { ReservationStatus };
