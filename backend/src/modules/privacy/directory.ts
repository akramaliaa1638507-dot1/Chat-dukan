import type { Queryable } from "../../db/pool.js";

/** Answers "does this customer belong to this shop?" from the customers table. */
export interface CustomerDirectory {
  exists(q: Queryable, shopId: string, customerId: string): Promise<boolean>;
}

/**
 * The real directory (phase 19). It runs on the shop transaction, so row level security already limits it to the shop, and the
 * shop id is in the WHERE as well. An anonymized customer still exists: a second deletion request is harmless and the export of
 * one shows only blanks.
 */
export const pgCustomerDirectory: CustomerDirectory = {
  async exists(q, shopId, customerId) {
    const { rows } = await q.query(
      "select 1 from public.customers where shop_id = $1 and id = $2",
      [shopId, customerId],
    );
    return rows.length > 0;
  },
};
