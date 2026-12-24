import { describe, expect, it } from "vitest";
import type { Queryable, TxRunner } from "../db/pool.js";
import { pgShopRunning } from "./shop-running.js";

const SHOP = "11111111-1111-4111-8111-111111111111";
const mkTx = (ok: unknown, seen: { shop: string | null; sql: string; params: unknown[] }[]) =>
  ({
    inJobTx: (shop: string | null, fn: (q: Queryable) => Promise<unknown>) =>
      fn({
        query: async (sql: string, params: unknown[]) => {
          seen.push({ shop, sql, params });
          return { rows: ok === undefined ? [] : [{ ok }] };
        },
      } as unknown as Queryable),
  }) as unknown as TxRunner;

describe("pgShopRunning", () => {
  it("asks private.shop_is_running in a transaction of that shop", async () => {
    const seen: { shop: string | null; sql: string; params: unknown[] }[] = [];
    expect(await pgShopRunning(mkTx(true, seen))(SHOP)).toBe(true);
    expect(seen).toEqual([
      { shop: SHOP, sql: "select private.shop_is_running($1) as ok", params: [SHOP] },
    ]);
  });
  it("false, null and no row all mean the shop does not run", async () => {
    for (const v of [false, null, undefined])
      expect(await pgShopRunning(mkTx(v, []))(SHOP)).toBe(false);
  });
});
