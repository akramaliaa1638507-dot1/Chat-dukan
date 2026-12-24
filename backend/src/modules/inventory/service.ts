import type {
  AdjustStockRequest,
  AdjustStockResult,
  InventoryItem,
  InventoryPage,
  ListInventoryQuery,
  ListMovementsQuery,
  MovementPage,
} from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import { DuplicateMovementError } from "./repo.js";
import type { InventoryRepo, ItemRow } from "./repo.js";

/** Facts about the shop, from the verified membership (never from the client). */
export interface InventoryShop {
  id: string;
}

export interface InventoryService {
  list(userId: string, shop: InventoryShop, query: ListInventoryQuery): Promise<InventoryPage>;
  movements(
    userId: string,
    shop: InventoryShop,
    variantId: string,
    query: ListMovementsQuery,
  ): Promise<MovementPage>;
  adjust(
    userId: string,
    shop: InventoryShop,
    body: AdjustStockRequest,
    requestId?: string,
  ): Promise<AdjustStockResult>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailableInventoryService: InventoryService = unavailable<InventoryService>();

const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;
const toItem = (r: ItemRow): InventoryItem => ({ ...r });

const notFound = () => new HttpError(404, "variant_not_found", "Variant not found");

/**
 * Reading stock needs inventory.read, changing it inventory.adjust (checked in the route). A change is ONE transaction:
 * the level row is locked, the new number is checked against what is reserved, the level is updated, one ledger row is
 * appended and one audit entry is written. The idempotency key makes a retry or a double tap harmless.
 */
export function createInventoryService(deps: {
  tx: TxRunner;
  repo: InventoryRepo;
}): InventoryService {
  const { tx, repo } = deps;

  async function item(q: Queryable, shopId: string, variantId: string): Promise<InventoryItem> {
    const { rows } = await repo.listItems(q, shopId, { variantId, limit: 1, offset: 0 });
    const row = rows[0];
    if (!row) throw notFound();
    return toItem(row);
  }

  async function replay(
    userId: string,
    shop: InventoryShop,
    body: AdjustStockRequest,
  ): Promise<AdjustStockResult> {
    return tx.inShopTx(userId, shop.id, async (q) => {
      const found = await repo.findMovementByKey(q, shop.id, `adjust:${body.idempotency_key}`);
      if (!found || found.variant_id !== body.variant_id) {
        throw new HttpError(
          409,
          "idempotency_key_reused",
          "This request key was already used for another change",
        );
      }
      return { item: await item(q, shop.id, body.variant_id), replayed: true };
    });
  }

  return {
    list: (userId, shop, query) =>
      tx.inShopTx(userId, shop.id, async (q) => {
        const { rows, total } = await repo.listItems(q, shop.id, {
          ...(query.q ? { search: query.q } : {}),
          ...(query.out_of_stock !== undefined ? { outOfStock: query.out_of_stock } : {}),
          limit: query.limit,
          offset: query.offset,
        });
        return { items: rows.map(toItem), total, limit: query.limit, offset: query.offset };
      }),

    movements: (userId, shop, variantId, query) =>
      tx.inShopTx(userId, shop.id, async (q) => {
        if (!(await repo.variantInfo(q, shop.id, variantId))) throw notFound();
        const { rows, total } = await repo.listMovements(
          q,
          shop.id,
          variantId,
          query.limit,
          query.offset,
        );
        return {
          movements: rows.map(({ variant_id: _v, ...m }) => m),
          total,
          limit: query.limit,
          offset: query.offset,
        };
      }),

    async adjust(userId, shop, body, requestId) {
      const key = `adjust:${body.idempotency_key}`;
      try {
        return await tx.inShopTx(userId, shop.id, async (q) => {
          // A request that was already applied answers with the current state and changes nothing.
          const earlier = await repo.findMovementByKey(q, shop.id, key);
          if (earlier) {
            if (earlier.variant_id !== body.variant_id)
              throw new HttpError(
                409,
                "idempotency_key_reused",
                "This request key was already used for another change",
              );
            return { item: await item(q, shop.id, body.variant_id), replayed: true };
          }

          const info = await repo.variantInfo(q, shop.id, body.variant_id);
          if (!info) throw notFound();
          if (info.variant_status !== "active" || info.product_status === "archived") {
            throw new HttpError(
              409,
              "variant_archived",
              "This variant is archived; its stock cannot be changed",
            );
          }

          await repo.ensureLevel(q, shop.id, body.variant_id);
          const level = await repo.lockLevel(q, shop.id, body.variant_id);
          if (!level) throw notFound();

          const target =
            body.change.mode === "set"
              ? round4(body.change.quantity)
              : round4(level.on_hand + body.change.delta);
          if (!info.allows_fraction && target !== Math.trunc(target)) {
            throw new HttpError(
              422,
              "fraction_not_allowed",
              "This variant is sold in whole units only",
              undefined,
              {},
              [{ path: "change", message: "Whole numbers only" }],
            );
          }
          if (target < 0) throw new HttpError(409, "negative_stock", "Stock cannot go below zero");
          if (target < level.reserved) {
            throw new HttpError(
              409,
              "below_reserved",
              "Stock cannot go below what is reserved",
              `Orders hold ${level.reserved}; stock cannot go below that`,
            );
          }
          const delta = round4(target - level.on_hand);
          if (body.reason === "restock" && delta <= 0) {
            throw new HttpError(
              422,
              "restock_must_add",
              "A restock must add stock",
              undefined,
              {},
              [{ path: "reason", message: "A restock must add stock" }],
            );
          }
          if (delta === 0)
            return { item: await item(q, shop.id, body.variant_id), replayed: false }; // nothing to record

          const updated = await repo.setOnHand(q, shop.id, body.variant_id, target);
          if (!updated)
            throw new HttpError(409, "below_reserved", "Stock cannot go below what is reserved");
          await repo.insertMovement(q, shop.id, {
            variantId: body.variant_id,
            reason: body.reason,
            deltaOnHand: delta,
            deltaReserved: 0,
            onHandAfter: updated.on_hand,
            reservedAfter: updated.reserved,
            source: "user",
            actorId: userId,
            ...(body.note ? { note: body.note } : {}),
            idempotencyKey: key,
          });
          await writeAudit(q, {
            shopId: shop.id,
            actor: { type: "user", id: userId },
            action: "inventory.adjust",
            entityType: "variant",
            entityId: body.variant_id,
            before: { on_hand: level.on_hand },
            after: { on_hand: updated.on_hand, reason: body.reason },
            ...(requestId ? { requestId } : {}),
          });
          return { item: await item(q, shop.id, body.variant_id), replayed: false };
        });
      } catch (err) {
        // Two requests with the same key at the same moment: the database let one in. The other answers as a repeat.
        if (err instanceof DuplicateMovementError) return replay(userId, shop, body);
        throw err;
      }
    },
  };
}
