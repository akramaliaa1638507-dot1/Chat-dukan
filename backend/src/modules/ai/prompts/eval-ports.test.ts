import { describe, expect, it } from "vitest";
import { pgEvalPorts } from "./eval-ports.js";
import type { Queryable, TxRunner } from "../../../db/pool.js";

const SHOP = "22222222-2222-4222-8222-222222222222";
const VER = "33333333-3333-4333-8333-333333333333";

function fakeTx(rows: unknown[], rowCount: number) {
  const calls: { sql: string; values: unknown[] | undefined; shop: string | null }[] = [];
  const run = async <T>(shop: string | null, fn: (q: Queryable) => Promise<T>): Promise<T> =>
    fn({
      query: async (sql: string, values?: unknown[]) => {
        calls.push({ sql, values, shop });
        return { rows: rows as never[], rowCount };
      },
    });
  const tx: TxRunner = {
    inUserTx: () => {
      throw new Error("not used");
    },
    inShopTx: () => {
      throw new Error("not used");
    },
    inJobTx: run,
    inAgentTx: () => {
      throw new Error("not used");
    },
  };
  return { tx, calls };
}

describe("pgEvalPorts", () => {
  it("start takes the hash from the version in the shop's own transaction, and fails when the version is not there", async () => {
    const ok = fakeTx([{ id: "run-1" }], 1);
    expect(
      await pgEvalPorts(ok.tx).start({
        shopId: SHOP,
        versionId: VER,
        setKey: "s",
        setHash: "h".repeat(64),
        thresholdMilli: 900,
      }),
    ).toBe("run-1");
    expect(ok.calls[0]?.shop).toBe(SHOP);
    expect(ok.calls[0]?.sql).toMatch(/v\.content_hash/);
    expect(ok.calls[0]?.sql).toMatch(/v\.shop_id = \$2/);
    expect(ok.calls[0]?.values).toEqual([VER, SHOP, "s", "h".repeat(64), 900]);
    const none = fakeTx([], 0);
    await expect(
      pgEvalPorts(none.tx).start({
        shopId: SHOP,
        versionId: VER,
        setKey: "s",
        setHash: "h".repeat(64),
        thresholdMilli: 900,
      }),
    ).rejects.toThrow();
  });

  it("finish updates only a pending run of this shop and fails when no row changed", async () => {
    const ok = fakeTx([], 1);
    await pgEvalPorts(ok.tx).finish({
      shopId: SHOP,
      runId: "run-1",
      result: {
        outcome: "passed",
        casesTotal: 4,
        casesPassed: 4,
        scoreMilli: 1000,
        errorReason: null,
      },
    });
    expect(ok.calls[0]?.sql).toMatch(/outcome = 'pending'/);
    expect(ok.calls[0]?.sql).toMatch(/shop_id = \$2/);
    expect(ok.calls[0]?.values).toEqual(["run-1", SHOP, "passed", 4, 4, 1000, null]);
    const none = fakeTx([], 0);
    await expect(
      pgEvalPorts(none.tx).finish({
        shopId: SHOP,
        runId: "r",
        result: {
          outcome: "failed",
          casesTotal: 1,
          casesPassed: 0,
          scoreMilli: 0,
          errorReason: null,
        },
      }),
    ).rejects.toThrow();
  });
});
