import type { Queryable, TxRunner } from "../../db/pool.js";

/** Test helper (not used by production code): a transaction runner that just runs the function with a fake connection. */
export const Q = {} as Queryable;
export const passTx: TxRunner = {
  inUserTx: (_u, fn) => fn(Q),
  inShopTx: (_u, _s, fn) => fn(Q),
  inJobTx: (_s, fn) => fn(Q),
  inAgentTx: (_s, fn) => fn(Q),
};
