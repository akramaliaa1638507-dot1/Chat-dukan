import type { Queryable } from "../../db/pool.js";
import type { InventoryRepo } from "./repo.js";

/**
 * Sets counted stock to what an outside system says (phase 186 part 2), with a ledger row. Call inside one transaction of the
 * shop. Stock never goes below what orders already hold, or below zero; fractions are cut. Returns false when nothing changed.
 */
export async function setExternalStock(repo: InventoryRepo, q: Queryable, shopId: string, variantId: string, quantity: number): Promise<boolean> {
  await repo.ensureLevel(q, shopId, variantId);
  const level = await repo.lockLevel(q, shopId, variantId);
  if (!level) return false;
  const target = Math.max(Math.trunc(Math.min(quantity, 1_000_000_000)), level.reserved, 0);
  const delta = Math.round((target - level.on_hand) * 10_000) / 10_000;
  if (delta === 0) return false;
  const updated = await repo.setOnHand(q, shopId, variantId, target);
  if (!updated) return false;
  await repo.insertMovement(q, shopId, {
    variantId,
    reason: "external_sync",
    deltaOnHand: delta,
    deltaReserved: 0,
    onHandAfter: updated.on_hand,
    reservedAfter: updated.reserved,
    source: "external",
    // The level is locked and its version grows on every change, so this key is new each time.
    idempotencyKey: `shopify:${variantId}:${level.version}`,
  });
  return true;
}
