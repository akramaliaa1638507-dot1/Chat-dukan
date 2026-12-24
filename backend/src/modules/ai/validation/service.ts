import type { TxRunner } from "../../../db/pool.js";
import { addressRulesFor } from "./address.js";
import type { AddressDraft } from "./address.js";
import { checkOrderContext } from "./check.js";
import type { ContextCheck } from "./check.js";
import type { ContextRepo } from "./repo.js";

export interface OrderContextService {
  /** Address completeness, delivery coverage of the city and payment availability for ONE shop. Reads only. Null if the shop does not exist. */
  check(shopId: string, draft: AddressDraft): Promise<ContextCheck | null>;
}

/**
 * Stage 4, address side (phase 27-2). One agent transaction (actor ai, row security of the shop, reads only), then pure code. No external
 * call inside the transaction. Nothing calls it yet: the reply pipeline (28) and the agent runtime (33A) will.
 */
export function createOrderContextService(deps: {
  tx: TxRunner;
  repo: ContextRepo;
}): OrderContextService {
  return {
    async check(shopId, draft) {
      const row = await deps.tx.inAgentTx(shopId, (q) => deps.repo.load(q, shopId));
      if (!row) return null;
      return checkOrderContext(draft, addressRulesFor(row.country), row.facts);
    },
  };
}
