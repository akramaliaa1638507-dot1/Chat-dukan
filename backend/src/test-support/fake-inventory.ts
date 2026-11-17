import type { Queryable } from "../db/pool.js";
import { DuplicateMovementError } from "../modules/inventory/repo.js";
import type {
  DriftRow,
  InventoryRepo,
  ItemFilter,
  ItemRow,
  LevelRow,
  MovementRow,
  NewMovement,
  NewReservation,
  ReservationRow,
  ReservationStatus,
  VariantInfo,
} from "../modules/inventory/repo.js";
import type { FakePrivacyEnv } from "./fake-privacy.js";

interface FVariant {
  shop_id: string;
  id: string;
  product_id: string;
  product_name: string;
  variant_name: string;
  sku: string | null;
  unit_code: string;
  allows_fraction: boolean;
  tracking: "none" | "serial" | "batch";
  product_status: "draft" | "active" | "archived";
  variant_status: "active" | "archived";
  position: number;
}
interface FLevel {
  shop_id: string;
  variant_id: string;
  on_hand: number;
  reserved: number;
  version: number;
  updated_at: string;
}
interface FReservation extends ReservationRow {
  shop_id: string;
  release_reason: string | null;
}
interface FMovement extends MovementRow {
  shop_id: string;
  key: string;
  reservation_id: string | null;
}
interface Store {
  variants: FVariant[];
  levels: FLevel[];
  reservations: FReservation[];
  movements: FMovement[];
  counter: number;
}

const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;

/**
 * In-memory stand-in for the inventory tables, used only in tests. It keeps the rules of migration 13 that the code relies on:
 * the CHECK constraints (nothing below zero, reserved never above on_hand), the conditional UPDATEs, the one-live-hold-per-order
 * index, the idempotency key of the ledger, the whole-quantity rule of units, and shop scoping. State lives in the privacy
 * environment so a failed transaction rolls it back. It does NOT test SQL and cannot race (JavaScript is single threaded).
 */
export class FakeInventoryRepo implements InventoryRepo {
  constructor(private readonly env: FakePrivacyEnv) {}

  get store(): Store {
    return (this.env.state["inventory"] ??= {
      variants: [],
      levels: [],
      reservations: [],
      movements: [],
      counter: 0,
    }) as Store;
  }
  private newId(): string {
    this.store.counter += 1;
    return `00000000-0000-4000-9000-${String(this.store.counter).padStart(12, "0")}`;
  }

  /** Test helper: a variant of a shop with a chosen id (the HTTP matrix needs the same id in two shops). */
  seedVariant(
    shopId: string,
    variantId: string,
    o: Partial<
      Pick<
        FVariant,
        | "product_name"
        | "variant_name"
        | "sku"
        | "unit_code"
        | "allows_fraction"
        | "tracking"
        | "product_status"
        | "variant_status"
        | "position"
      >
    > & { productId?: string } = {},
  ): void {
    this.store.variants.push({
      shop_id: shopId,
      id: variantId,
      product_id: o.productId ?? this.newId(),
      product_name: o.product_name ?? "Product",
      variant_name: o.variant_name ?? "Standard",
      sku: o.sku ?? null,
      unit_code: o.unit_code ?? "piece",
      allows_fraction: o.allows_fraction ?? false,
      tracking: o.tracking ?? "none",
      product_status: o.product_status ?? "active",
      variant_status: o.variant_status ?? "active",
      position: o.position ?? 0,
    });
  }

  private level(shopId: string, variantId: string): FLevel | undefined {
    return this.store.levels.find((l) => l.shop_id === shopId && l.variant_id === variantId);
  }
  private view(l: FLevel): LevelRow {
    return {
      variant_id: l.variant_id,
      on_hand: l.on_hand,
      reserved: l.reserved,
      available: round4(l.on_hand - l.reserved),
      version: l.version,
      updated_at: l.updated_at,
    };
  }
  /** The CHECK constraints of inventory_levels. A violation is a bug in the code under test. */
  private checked(l: FLevel, v: FVariant | undefined): void {
    if (l.on_hand < 0 || l.reserved < 0 || l.reserved > l.on_hand)
      throw new Error(`CHECK violated: on_hand ${l.on_hand}, reserved ${l.reserved}`);
    if (
      v &&
      !v.allows_fraction &&
      (l.on_hand !== Math.trunc(l.on_hand) || l.reserved !== Math.trunc(l.reserved))
    )
      throw new Error("CHECK violated: whole quantities only");
  }
  private touch(l: FLevel): void {
    l.version += 1;
    l.updated_at = "2026-11-09T10:00:00.000Z";
  }
  private variant(shopId: string, variantId: string): FVariant | undefined {
    return this.store.variants.find((v) => v.shop_id === shopId && v.id === variantId);
  }

  listItems(
    _q: Queryable,
    shopId: string,
    f: ItemFilter,
  ): Promise<{ rows: ItemRow[]; total: number }> {
    let vs = this.store.variants.filter(
      (v) =>
        v.shop_id === shopId && v.variant_status === "active" && v.product_status !== "archived",
    );
    if (f.variantId) vs = vs.filter((v) => v.id === f.variantId);
    if (f.search) {
      const s = f.search.toLowerCase();
      vs = vs.filter(
        (v) =>
          v.product_name.toLowerCase().includes(s) ||
          v.variant_name.toLowerCase().includes(s) ||
          (v.sku ?? "").toLowerCase().includes(s),
      );
    }
    const rows: ItemRow[] = vs
      .map((v) => {
        const l = this.level(shopId, v.id);
        return {
          variant_id: v.id,
          product_id: v.product_id,
          product_name: v.product_name,
          variant_name: v.variant_name,
          sku: v.sku,
          unit_code: v.unit_code,
          tracking: v.tracking,
          product_status: v.product_status,
          variant_status: v.variant_status,
          counted: l !== undefined,
          on_hand: l?.on_hand ?? 0,
          reserved: l?.reserved ?? 0,
          available: l ? round4(l.on_hand - l.reserved) : 0,
          version: l?.version ?? 0,
          updated_at: l?.updated_at ?? null,
        };
      })
      .filter((r) => (f.outOfStock === true ? r.available <= 0 : true))
      .sort(
        (a, b) =>
          a.product_name.localeCompare(b.product_name) || a.variant_id.localeCompare(b.variant_id),
      );
    return Promise.resolve({ rows: rows.slice(f.offset, f.offset + f.limit), total: rows.length });
  }

  variantInfo(_q: Queryable, shopId: string, variantId: string): Promise<VariantInfo | null> {
    const v = this.variant(shopId, variantId);
    return Promise.resolve(
      v
        ? {
            id: v.id,
            product_status: v.product_status,
            variant_status: v.variant_status,
            unit_code: v.unit_code,
            allows_fraction: v.allows_fraction,
          }
        : null,
    );
  }

  ensureLevel(_q: Queryable, shopId: string, variantId: string): Promise<void> {
    if (!this.variant(shopId, variantId))
      return Promise.reject(new Error("FK violated: no such variant in this shop"));
    if (!this.level(shopId, variantId))
      this.store.levels.push({
        shop_id: shopId,
        variant_id: variantId,
        on_hand: 0,
        reserved: 0,
        version: 1,
        updated_at: "2026-11-09T10:00:00.000Z",
      });
    return Promise.resolve();
  }
  getLevel(_q: Queryable, shopId: string, variantId: string): Promise<LevelRow | null> {
    const l = this.level(shopId, variantId);
    return Promise.resolve(l ? this.view(l) : null);
  }
  lockLevel(q: Queryable, shopId: string, variantId: string): Promise<LevelRow | null> {
    return this.getLevel(q, shopId, variantId);
  }
  reserveLevel(
    _q: Queryable,
    shopId: string,
    variantId: string,
    qty: number,
  ): Promise<LevelRow | null> {
    const l = this.level(shopId, variantId);
    if (!l || round4(l.on_hand - l.reserved) < qty) return Promise.resolve(null);
    l.reserved = round4(l.reserved + qty);
    this.checked(l, this.variant(shopId, variantId));
    this.touch(l);
    return Promise.resolve(this.view(l));
  }
  releaseLevel(
    _q: Queryable,
    shopId: string,
    variantId: string,
    qty: number,
  ): Promise<LevelRow | null> {
    const l = this.level(shopId, variantId);
    if (!l || l.reserved < qty) return Promise.resolve(null);
    l.reserved = round4(l.reserved - qty);
    this.checked(l, this.variant(shopId, variantId));
    this.touch(l);
    return Promise.resolve(this.view(l));
  }
  commitLevel(
    _q: Queryable,
    shopId: string,
    variantId: string,
    qty: number,
  ): Promise<LevelRow | null> {
    const l = this.level(shopId, variantId);
    if (!l || l.reserved < qty || l.on_hand < qty) return Promise.resolve(null);
    l.on_hand = round4(l.on_hand - qty);
    l.reserved = round4(l.reserved - qty);
    this.checked(l, this.variant(shopId, variantId));
    this.touch(l);
    return Promise.resolve(this.view(l));
  }
  setOnHand(
    _q: Queryable,
    shopId: string,
    variantId: string,
    value: number,
  ): Promise<LevelRow | null> {
    const l = this.level(shopId, variantId);
    if (!l || value < l.reserved) return Promise.resolve(null);
    l.on_hand = value;
    this.checked(l, this.variant(shopId, variantId));
    this.touch(l);
    return Promise.resolve(this.view(l));
  }

  insertMovement(_q: Queryable, shopId: string, m: NewMovement): Promise<void> {
    if (this.store.movements.some((x) => x.shop_id === shopId && x.key === m.idempotencyKey))
      return Promise.reject(new DuplicateMovementError());
    if (m.deltaOnHand === 0 && m.deltaReserved === 0)
      return Promise.reject(new Error("CHECK violated: a movement must change something"));
    if (!this.variant(shopId, m.variantId))
      return Promise.reject(new Error("FK violated: no such variant in this shop"));
    this.store.counter += 1;
    this.store.movements.push({
      shop_id: shopId,
      key: m.idempotencyKey,
      id: this.store.counter,
      variant_id: m.variantId,
      reason: m.reason,
      delta_on_hand: m.deltaOnHand,
      delta_reserved: m.deltaReserved,
      on_hand_after: m.onHandAfter,
      reserved_after: m.reservedAfter,
      source: m.source,
      note: m.note ?? null,
      order_id: m.orderId ?? null,
      reservation_id: m.reservationId ?? null,
      created_at: `2026-11-09T10:00:${String(this.store.counter % 60).padStart(2, "0")}.000Z`,
    });
    return Promise.resolve();
  }
  findMovementByKey(
    _q: Queryable,
    shopId: string,
    key: string,
  ): Promise<{ variant_id: string } | null> {
    const m = this.store.movements.find((x) => x.shop_id === shopId && x.key === key);
    return Promise.resolve(m ? { variant_id: m.variant_id } : null);
  }
  listMovements(
    _q: Queryable,
    shopId: string,
    variantId: string,
    limit: number,
    offset: number,
  ): Promise<{ rows: MovementRow[]; total: number }> {
    const all = this.store.movements
      .filter((m) => m.shop_id === shopId && m.variant_id === variantId)
      .sort((a, b) => b.id - a.id);
    const rows = all
      .slice(offset, offset + limit)
      .map(({ shop_id: _s, key: _k, reservation_id: _r, ...m }) => m);
    return Promise.resolve({ rows, total: all.length });
  }

  insertReservation(_q: Queryable, shopId: string, r: NewReservation): Promise<ReservationRow> {
    if (!this.variant(shopId, r.variantId))
      return Promise.reject(new Error("FK violated: no such variant in this shop"));
    if (
      this.store.reservations.some(
        (x) =>
          x.shop_id === shopId &&
          x.order_id === r.orderId &&
          x.variant_id === r.variantId &&
          x.status === "active",
      )
    ) {
      return Promise.reject(
        Object.assign(new Error("unique violated: one live hold per order and variant"), {
          code: "23505",
        }),
      );
    }
    const row: FReservation = {
      shop_id: shopId,
      id: this.newId(),
      variant_id: r.variantId,
      order_id: r.orderId,
      quantity: r.quantity,
      status: "active",
      expires_at: r.expiresAt ? r.expiresAt.toISOString() : null,
      release_reason: null,
    };
    this.store.reservations.push(row);
    return Promise.resolve(this.out(row));
  }
  private out(r: FReservation): ReservationRow {
    return {
      id: r.id,
      variant_id: r.variant_id,
      order_id: r.order_id,
      quantity: r.quantity,
      status: r.status,
      expires_at: r.expires_at,
    };
  }
  findActiveReservation(
    _q: Queryable,
    shopId: string,
    orderId: string,
    variantId: string,
  ): Promise<ReservationRow | null> {
    const r = this.store.reservations.find(
      (x) =>
        x.shop_id === shopId &&
        x.order_id === orderId &&
        x.variant_id === variantId &&
        x.status === "active",
    );
    return Promise.resolve(r ? this.out(r) : null);
  }
  lockActiveForOrder(_q: Queryable, shopId: string, orderId: string): Promise<ReservationRow[]> {
    return Promise.resolve(
      this.store.reservations
        .filter((x) => x.shop_id === shopId && x.order_id === orderId && x.status === "active")
        .sort((a, b) => a.variant_id.localeCompare(b.variant_id))
        .map((r) => this.out(r)),
    );
  }
  finishReservation(
    _q: Queryable,
    shopId: string,
    id: string,
    to: Exclude<ReservationStatus, "active">,
    reason: string | null,
  ): Promise<ReservationRow | null> {
    const r = this.store.reservations.find(
      (x) => x.shop_id === shopId && x.id === id && x.status === "active",
    );
    if (!r) return Promise.resolve(null);
    r.status = to;
    r.release_reason = reason;
    return Promise.resolve(this.out(r));
  }
  lockDueReservations(
    _q: Queryable,
    shopId: string,
    now: Date,
    limit: number,
  ): Promise<ReservationRow[]> {
    return Promise.resolve(
      this.store.reservations
        .filter(
          (x) =>
            x.shop_id === shopId &&
            x.status === "active" &&
            x.expires_at !== null &&
            new Date(x.expires_at).getTime() <= now.getTime(),
        )
        .sort((a, b) => (a.expires_at ?? "").localeCompare(b.expires_at ?? ""))
        .slice(0, limit)
        .map((r) => this.out(r)),
    );
  }

  findDrift(_q: Queryable, shopId: string, limit: number): Promise<DriftRow[]> {
    const rows: DriftRow[] = [];
    for (const l of this.store.levels.filter((x) => x.shop_id === shopId)) {
      const ms = this.store.movements.filter(
        (m) => m.shop_id === shopId && m.variant_id === l.variant_id,
      );
      const ledgerOnHand = round4(ms.reduce((s, m) => s + m.delta_on_hand, 0));
      const ledgerReserved = round4(ms.reduce((s, m) => s + m.delta_reserved, 0));
      const active = round4(
        this.store.reservations
          .filter(
            (r) => r.shop_id === shopId && r.variant_id === l.variant_id && r.status === "active",
          )
          .reduce((s, r) => s + r.quantity, 0),
      );
      if (l.on_hand !== ledgerOnHand || l.reserved !== ledgerReserved || l.reserved !== active) {
        rows.push({
          variant_id: l.variant_id,
          on_hand: l.on_hand,
          reserved: l.reserved,
          ledger_on_hand: ledgerOnHand,
          ledger_reserved: ledgerReserved,
          active_reserved: active,
        });
      }
    }
    return Promise.resolve(rows.slice(0, limit));
  }
}
