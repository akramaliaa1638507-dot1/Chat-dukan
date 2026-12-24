import type { MovementReason, MovementSource } from "@chatdukan/shared";
import type { Queryable } from "../../db/pool.js";
import { likePattern } from "../catalog/repo.js";

/** The same idempotency key was already used for a movement of this shop (the database refused the second one). */
export class DuplicateMovementError extends Error {
  constructor() {
    super("this stock movement was already recorded");
    this.name = "DuplicateMovementError";
  }
}

export interface LevelRow {
  variant_id: string;
  on_hand: number;
  reserved: number;
  available: number;
  version: number;
  updated_at: string;
}

export interface ItemRow {
  variant_id: string;
  product_id: string;
  product_name: string;
  variant_name: string;
  sku: string | null;
  unit_code: string;
  tracking: "none" | "serial" | "batch";
  product_status: "draft" | "active" | "archived";
  variant_status: "active" | "archived";
  counted: boolean;
  on_hand: number;
  reserved: number;
  available: number;
  version: number;
  updated_at: string | null;
}

/** What the stock code needs to know about a variant before touching its stock. */
export interface VariantInfo {
  id: string;
  product_status: "draft" | "active" | "archived";
  variant_status: "active" | "archived";
  unit_code: string;
  allows_fraction: boolean;
}

export type ReservationStatus = "active" | "committed" | "released" | "expired";
export interface ReservationRow {
  id: string;
  variant_id: string;
  order_id: string;
  quantity: number;
  status: ReservationStatus;
  expires_at: string | null;
}

export interface NewReservation {
  variantId: string;
  orderId: string;
  quantity: number;
  expiresAt: Date | null;
}

export interface NewMovement {
  variantId: string;
  reason: MovementReason;
  deltaOnHand: number;
  deltaReserved: number;
  onHandAfter: number;
  reservedAfter: number;
  orderId?: string;
  reservationId?: string;
  source: MovementSource;
  actorId?: string;
  note?: string;
  idempotencyKey: string;
}

export interface MovementRow {
  id: number;
  variant_id: string;
  reason: MovementReason;
  delta_on_hand: number;
  delta_reserved: number;
  on_hand_after: number;
  reserved_after: number;
  source: MovementSource;
  note: string | null;
  order_id: string | null;
  created_at: string;
}

export interface DriftRow {
  variant_id: string;
  on_hand: number;
  reserved: number;
  /** Sum of the ledger. Must equal on_hand. */
  ledger_on_hand: number;
  /** Sum of the ledger. Must equal reserved. */
  ledger_reserved: number;
  /** Sum of the live reservations. Must equal reserved. */
  active_reserved: number;
}

export interface ItemFilter {
  search?: string;
  outOfStock?: boolean;
  variantId?: string;
  limit: number;
  offset: number;
}

/**
 * Storage for the stock of ONE shop. Every function runs on the Queryable of an open shop (or job) transaction with row
 * level security on. The level functions are single statements that carry their own condition, so the database decides:
 * a `null` answer means "the condition did not hold, nothing changed" (not enough stock, would go below what is reserved).
 */
export interface InventoryRepo {
  listItems(
    q: Queryable,
    shopId: string,
    f: ItemFilter,
  ): Promise<{ rows: ItemRow[]; total: number }>;
  variantInfo(q: Queryable, shopId: string, variantId: string): Promise<VariantInfo | null>;

  /** Makes sure a level row exists (zero stock). Does nothing when it already does. */
  ensureLevel(q: Queryable, shopId: string, variantId: string): Promise<void>;
  getLevel(q: Queryable, shopId: string, variantId: string): Promise<LevelRow | null>;
  /** Reads the level and locks its row until the transaction ends. */
  lockLevel(q: Queryable, shopId: string, variantId: string): Promise<LevelRow | null>;
  /** reserved += qty only if on_hand - reserved >= qty. */
  reserveLevel(
    q: Queryable,
    shopId: string,
    variantId: string,
    qty: number,
  ): Promise<LevelRow | null>;
  /** reserved -= qty only if reserved >= qty. */
  releaseLevel(
    q: Queryable,
    shopId: string,
    variantId: string,
    qty: number,
  ): Promise<LevelRow | null>;
  /** on_hand -= qty and reserved -= qty only if both are at least qty. */
  commitLevel(
    q: Queryable,
    shopId: string,
    variantId: string,
    qty: number,
  ): Promise<LevelRow | null>;
  /** on_hand = value only if value >= reserved. The caller holds the row lock (lockLevel). */
  setOnHand(
    q: Queryable,
    shopId: string,
    variantId: string,
    value: number,
  ): Promise<LevelRow | null>;

  /** Appends one ledger row. Throws DuplicateMovementError when the idempotency key was used before in this shop. */
  insertMovement(q: Queryable, shopId: string, m: NewMovement): Promise<void>;
  findMovementByKey(
    q: Queryable,
    shopId: string,
    key: string,
  ): Promise<{ variant_id: string } | null>;
  listMovements(
    q: Queryable,
    shopId: string,
    variantId: string,
    limit: number,
    offset: number,
  ): Promise<{ rows: MovementRow[]; total: number }>;

  insertReservation(q: Queryable, shopId: string, r: NewReservation): Promise<ReservationRow>;
  findActiveReservation(
    q: Queryable,
    shopId: string,
    orderId: string,
    variantId: string,
  ): Promise<ReservationRow | null>;
  /** Live reservations of an order, locked, in variant id order (the same order everywhere, so two jobs never wait on each other in a circle). */
  lockActiveForOrder(q: Queryable, shopId: string, orderId: string): Promise<ReservationRow[]>;
  /** Moves a reservation out of `active`. Returns null when it was no longer active (somebody else got there first). */
  finishReservation(
    q: Queryable,
    shopId: string,
    id: string,
    to: Exclude<ReservationStatus, "active">,
    reason: string | null,
  ): Promise<ReservationRow | null>;
  /** Live reservations whose timer ran out, locked, skipping rows another worker already holds. */
  lockDueReservations(
    q: Queryable,
    shopId: string,
    now: Date,
    limit: number,
  ): Promise<ReservationRow[]>;

  /** Levels that disagree with the ledger or with the live reservations. Empty means all is well. */
  findDrift(q: Queryable, shopId: string, limit: number): Promise<DriftRow[]>;
}

// ---------------------------------------------------------------- Postgres

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const num = (v: string | number): number => Number(v);

interface LevelDb {
  variant_id: string;
  on_hand: string | number;
  reserved: string | number;
  available: string | number;
  version: string | number;
  updated_at: Date | string;
}
const LEVEL_COLS = "variant_id, on_hand, reserved, available, version, updated_at";
const toLevel = (r: LevelDb): LevelRow => ({
  variant_id: r.variant_id,
  on_hand: num(r.on_hand),
  reserved: num(r.reserved),
  available: num(r.available),
  version: num(r.version),
  updated_at: iso(r.updated_at),
});

interface ReservationDb {
  id: string;
  variant_id: string;
  order_id: string;
  quantity: string | number;
  status: ReservationStatus;
  expires_at: Date | string | null;
}
const RESERVATION_COLS = "id, variant_id, order_id, quantity, status, expires_at";
const toReservation = (r: ReservationDb): ReservationRow => ({
  id: r.id,
  variant_id: r.variant_id,
  order_id: r.order_id,
  quantity: num(r.quantity),
  status: r.status,
  expires_at: r.expires_at === null ? null : iso(r.expires_at),
});

interface MovementDb {
  id: string | number;
  variant_id: string;
  reason: MovementReason;
  delta_on_hand: string | number;
  delta_reserved: string | number;
  on_hand_after: string | number;
  reserved_after: string | number;
  source: MovementSource;
  note: string | null;
  order_id: string | null;
  created_at: Date | string;
}

function pgCode(err: unknown): { code?: string; constraint?: string } {
  return typeof err === "object" && err !== null
    ? (err as { code?: string; constraint?: string })
    : {};
}

export const pgInventoryRepo: InventoryRepo = {
  async listItems(q, shopId, f) {
    const where = ["v.shop_id = $1", "v.status = 'active'", "p.status <> 'archived'"];
    const values: unknown[] = [shopId];
    if (f.variantId) {
      values.push(f.variantId);
      where.push(`v.id = $${values.length}`);
    }
    if (f.search) {
      values.push(likePattern(f.search));
      const n = values.length;
      where.push(
        `(p.name ilike $${n} escape '\\' or v.name ilike $${n} escape '\\' or v.sku ilike $${n} escape '\\')`,
      );
    }
    if (f.outOfStock === true) where.push("coalesce(l.available, 0) <= 0");
    const clause = where.join(" and ");
    const from = `from public.product_variants v
        join public.products p on p.shop_id = v.shop_id and p.id = v.product_id
        left join public.inventory_levels l on l.shop_id = v.shop_id and l.variant_id = v.id
       where ${clause}`;
    const total = await q.query<{ n: string }>(`select count(*) as n ${from}`, values);
    values.push(f.limit, f.offset);
    const { rows } = await q.query<{
      variant_id: string;
      product_id: string;
      product_name: string;
      variant_name: string;
      sku: string | null;
      unit_code: string;
      tracking: "none" | "serial" | "batch";
      product_status: "draft" | "active" | "archived";
      variant_status: "active" | "archived";
      counted: boolean;
      on_hand: string | number;
      reserved: string | number;
      available: string | number;
      version: string | number;
      updated_at: Date | string | null;
    }>(
      `select v.id as variant_id, v.product_id, p.name as product_name, v.name as variant_name, v.sku, v.unit_code, v.tracking,
              p.status as product_status, v.status as variant_status,
              (l.variant_id is not null) as counted,
              coalesce(l.on_hand, 0) as on_hand, coalesce(l.reserved, 0) as reserved, coalesce(l.available, 0) as available,
              coalesce(l.version, 0) as version, l.updated_at
         ${from}
        order by p.name, v.position, v.id
        limit $${values.length - 1} offset $${values.length}`,
      values,
    );
    return {
      total: Number(total.rows[0]?.n ?? 0),
      rows: rows.map((r) => ({
        ...r,
        on_hand: num(r.on_hand),
        reserved: num(r.reserved),
        available: num(r.available),
        version: num(r.version),
        updated_at: r.updated_at === null ? null : iso(r.updated_at),
      })),
    };
  },

  async variantInfo(q, shopId, variantId) {
    const { rows } = await q.query<{
      id: string;
      product_status: VariantInfo["product_status"];
      variant_status: VariantInfo["variant_status"];
      unit_code: string;
      allows_fraction: boolean;
    }>(
      `select v.id, p.status as product_status, v.status as variant_status, v.unit_code, u.allows_fraction
         from public.product_variants v
         join public.products p on p.shop_id = v.shop_id and p.id = v.product_id
         join public.catalog_units u on u.code = v.unit_code
        where v.shop_id = $1 and v.id = $2`,
      [shopId, variantId],
    );
    return rows[0] ?? null;
  },

  async ensureLevel(q, shopId, variantId) {
    await q.query(
      "insert into public.inventory_levels (shop_id, variant_id) values ($1, $2) on conflict (shop_id, variant_id) do nothing",
      [shopId, variantId],
    );
  },

  async getLevel(q, shopId, variantId) {
    const { rows } = await q.query<LevelDb>(
      `select ${LEVEL_COLS} from public.inventory_levels where shop_id = $1 and variant_id = $2`,
      [shopId, variantId],
    );
    return rows[0] ? toLevel(rows[0]) : null;
  },

  async lockLevel(q, shopId, variantId) {
    const { rows } = await q.query<LevelDb>(
      `select ${LEVEL_COLS} from public.inventory_levels where shop_id = $1 and variant_id = $2 for update`,
      [shopId, variantId],
    );
    return rows[0] ? toLevel(rows[0]) : null;
  },

  async reserveLevel(q, shopId, variantId, qty) {
    const { rows } = await q.query<LevelDb>(
      `update public.inventory_levels set reserved = reserved + $3
        where shop_id = $1 and variant_id = $2 and on_hand - reserved >= $3
        returning ${LEVEL_COLS}`,
      [shopId, variantId, qty],
    );
    return rows[0] ? toLevel(rows[0]) : null;
  },

  async releaseLevel(q, shopId, variantId, qty) {
    const { rows } = await q.query<LevelDb>(
      `update public.inventory_levels set reserved = reserved - $3
        where shop_id = $1 and variant_id = $2 and reserved >= $3
        returning ${LEVEL_COLS}`,
      [shopId, variantId, qty],
    );
    return rows[0] ? toLevel(rows[0]) : null;
  },

  async commitLevel(q, shopId, variantId, qty) {
    const { rows } = await q.query<LevelDb>(
      `update public.inventory_levels set on_hand = on_hand - $3, reserved = reserved - $3
        where shop_id = $1 and variant_id = $2 and reserved >= $3 and on_hand >= $3
        returning ${LEVEL_COLS}`,
      [shopId, variantId, qty],
    );
    return rows[0] ? toLevel(rows[0]) : null;
  },

  async setOnHand(q, shopId, variantId, value) {
    const { rows } = await q.query<LevelDb>(
      `update public.inventory_levels set on_hand = $3
        where shop_id = $1 and variant_id = $2 and $3 >= reserved
        returning ${LEVEL_COLS}`,
      [shopId, variantId, value],
    );
    return rows[0] ? toLevel(rows[0]) : null;
  },

  async insertMovement(q, shopId, m) {
    try {
      await q.query(
        `insert into public.inventory_movements
           (shop_id, variant_id, reason, delta_on_hand, delta_reserved, on_hand_after, reserved_after, order_id, reservation_id, source, actor_id, note, idempotency_key)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          shopId,
          m.variantId,
          m.reason,
          m.deltaOnHand,
          m.deltaReserved,
          m.onHandAfter,
          m.reservedAfter,
          m.orderId ?? null,
          m.reservationId ?? null,
          m.source,
          m.actorId ?? null,
          m.note ?? null,
          m.idempotencyKey,
        ],
      );
    } catch (err) {
      if (
        pgCode(err).code === "23505" &&
        pgCode(err).constraint === "inventory_movements_idempotency"
      )
        throw new DuplicateMovementError();
      throw err;
    }
  },

  async findMovementByKey(q, shopId, key) {
    const { rows } = await q.query<{ variant_id: string }>(
      "select variant_id from public.inventory_movements where shop_id = $1 and idempotency_key = $2",
      [shopId, key],
    );
    return rows[0] ?? null;
  },

  async listMovements(q, shopId, variantId, limit, offset) {
    const total = await q.query<{ n: string }>(
      "select count(*) as n from public.inventory_movements where shop_id = $1 and variant_id = $2",
      [shopId, variantId],
    );
    const { rows } = await q.query<MovementDb>(
      `select id, variant_id, reason, delta_on_hand, delta_reserved, on_hand_after, reserved_after, source, note, order_id, created_at
         from public.inventory_movements where shop_id = $1 and variant_id = $2
        order by created_at desc, id desc limit $3 offset $4`,
      [shopId, variantId, limit, offset],
    );
    return {
      total: Number(total.rows[0]?.n ?? 0),
      rows: rows.map((r) => ({
        id: num(r.id),
        variant_id: r.variant_id,
        reason: r.reason,
        delta_on_hand: num(r.delta_on_hand),
        delta_reserved: num(r.delta_reserved),
        on_hand_after: num(r.on_hand_after),
        reserved_after: num(r.reserved_after),
        source: r.source,
        note: r.note,
        order_id: r.order_id,
        created_at: iso(r.created_at),
      })),
    };
  },

  async insertReservation(q, shopId, r) {
    const { rows } = await q.query<ReservationDb>(
      `insert into public.stock_reservations (shop_id, variant_id, order_id, quantity, expires_at)
       values ($1, $2, $3, $4, $5) returning ${RESERVATION_COLS}`,
      [shopId, r.variantId, r.orderId, r.quantity, r.expiresAt],
    );
    return toReservation(rows[0] as ReservationDb);
  },

  async findActiveReservation(q, shopId, orderId, variantId) {
    const { rows } = await q.query<ReservationDb>(
      `select ${RESERVATION_COLS} from public.stock_reservations where shop_id = $1 and order_id = $2 and variant_id = $3 and status = 'active'`,
      [shopId, orderId, variantId],
    );
    return rows[0] ? toReservation(rows[0]) : null;
  },

  async lockActiveForOrder(q, shopId, orderId) {
    const { rows } = await q.query<ReservationDb>(
      `select ${RESERVATION_COLS} from public.stock_reservations where shop_id = $1 and order_id = $2 and status = 'active' order by variant_id for update`,
      [shopId, orderId],
    );
    return rows.map(toReservation);
  },

  async finishReservation(q, shopId, id, to, reason) {
    const { rows } = await q.query<ReservationDb>(
      `update public.stock_reservations set status = $3, release_reason = $4, finished_at = now()
        where shop_id = $1 and id = $2 and status = 'active'
        returning ${RESERVATION_COLS}`,
      [shopId, id, to, reason],
    );
    return rows[0] ? toReservation(rows[0]) : null;
  },

  async lockDueReservations(q, shopId, now, limit) {
    const { rows } = await q.query<ReservationDb>(
      `select ${RESERVATION_COLS} from public.stock_reservations
        where shop_id = $1 and status = 'active' and expires_at is not null and expires_at <= $2
        order by expires_at, variant_id limit $3 for update skip locked`,
      [shopId, now, limit],
    );
    return rows.map(toReservation);
  },

  async findDrift(q, shopId, limit) {
    const { rows } = await q.query<{
      variant_id: string;
      on_hand: string | number;
      reserved: string | number;
      ledger_on_hand: string | number;
      ledger_reserved: string | number;
      active_reserved: string | number;
    }>(
      `select l.variant_id, l.on_hand, l.reserved,
              coalesce((select sum(m.delta_on_hand) from public.inventory_movements m where m.shop_id = l.shop_id and m.variant_id = l.variant_id), 0) as ledger_on_hand,
              coalesce((select sum(m.delta_reserved) from public.inventory_movements m where m.shop_id = l.shop_id and m.variant_id = l.variant_id), 0) as ledger_reserved,
              coalesce((select sum(r.quantity) from public.stock_reservations r where r.shop_id = l.shop_id and r.variant_id = l.variant_id and r.status = 'active'), 0) as active_reserved
         from public.inventory_levels l
        where l.shop_id = $1
          and (l.on_hand <> coalesce((select sum(m.delta_on_hand) from public.inventory_movements m where m.shop_id = l.shop_id and m.variant_id = l.variant_id), 0)
            or l.reserved <> coalesce((select sum(m.delta_reserved) from public.inventory_movements m where m.shop_id = l.shop_id and m.variant_id = l.variant_id), 0)
            or l.reserved <> coalesce((select sum(r.quantity) from public.stock_reservations r where r.shop_id = l.shop_id and r.variant_id = l.variant_id and r.status = 'active'), 0))
        order by l.variant_id limit $2`,
      [shopId, limit],
    );
    return rows.map((r) => ({
      variant_id: r.variant_id,
      on_hand: num(r.on_hand),
      reserved: num(r.reserved),
      ledger_on_hand: num(r.ledger_on_hand),
      ledger_reserved: num(r.ledger_reserved),
      active_reserved: num(r.active_reserved),
    }));
  },
};
