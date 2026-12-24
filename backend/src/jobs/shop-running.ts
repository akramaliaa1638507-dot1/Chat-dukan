import type { TxRunner } from "../db/pool.js";

/**
 * Phase 163: may the jobs of this shop run? Asks migration 63 (`private.shop_is_running`: only `onboarding` and `active` run). The job runtime calls it
 * before every outbox and webhook event, so a closed or suspended shop stops the AI, outgoing and incoming WhatsApp and every other shop job in ONE place.
 */
export type ShopRunning = (shopId: string) => Promise<boolean>;

export function pgShopRunning(tx: TxRunner): ShopRunning {
  return async (shopId) => {
    const { rows } = await tx.inJobTx(shopId, (q) =>
      q.query<{ ok: boolean }>("select private.shop_is_running($1) as ok", [shopId]),
    );
    return rows[0]?.ok === true;
  };
}
