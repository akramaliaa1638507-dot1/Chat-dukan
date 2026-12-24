import type { TxRunner } from "../../../db/pool.js";
import type { MatchRepo } from "./repo.js";
import { lookupItems } from "./lookup.js";
import type { Lookup } from "./lookup.js";
import { resolveItems } from "./resolve.js";
import type { ItemInput, Resolution } from "./resolve.js";

/** Items from one message: at most the number the extraction format allows (20). More is cut, never matched. */
export const MAX_RESOLVE_ITEMS = 20;

export interface MatchingService {
  /** Matches and checks the items against the catalog and stock of ONE shop. Reads only. */
  resolve(shopId: string, items: readonly ItemInput[]): Promise<Resolution>;
  /** The same matching for a QUESTION (price, stock state): no quantity, no quote, nothing promised. Reads only (phase 28B-3). */
  lookup(shopId: string, items: readonly ItemInput[]): Promise<Lookup>;
}

/**
 * The pipeline entry for stages 3 and 4 (phase 27-1). One agent transaction (actor ai, row security of the shop, reads only), then the
 * pure matching and quote code. No external call inside the transaction (brief rule 1). Nothing calls it yet: the reply pipeline (28)
 * and the agent runtime (33A) will.
 */
export function createMatchingService(deps: { tx: TxRunner; repo: MatchRepo }): MatchingService {
  const load = (shopId: string) =>
    deps.tx.inAgentTx(shopId, async (q) => ({
      ...(await deps.repo.loadMatchable(q, shopId)),
      currency: await deps.repo.currency(q, shopId),
    }));
  return {
    async resolve(shopId, items) {
      const { variants, truncated, currency } = await load(shopId);
      return resolveItems(variants, items.slice(0, MAX_RESOLVE_ITEMS), { currency, truncated });
    },
    async lookup(shopId, items) {
      const { variants, truncated, currency } = await load(shopId);
      return lookupItems(variants, items.slice(0, MAX_RESOLVE_ITEMS), { currency, truncated });
    },
  };
}
