import { describe, expect, it } from "vitest";
import type { TxRunner } from "../../db/pool.js";
import { runCourierReliability } from "./reliability.js";

describe("courier reliability", () => {
  it("runs each shop in its own transaction and goes on after a failure", async () => {
    const seen: string[] = [];
    const tx = {
      inJobTx: async (shop: string | null, fn: (q: unknown) => Promise<unknown>) =>
        fn({
          query: async () => {
            if (shop === "b") throw new Error("no");
            seen.push(shop as string);
            return { rows: [] };
          },
        }),
    } as unknown as TxRunner;
    const out = await runCourierReliability({ tx, listShopIds: async () => ["a", "b", "c"] }, { signal: new AbortController().signal, logger: { error: () => undefined } });
    expect(out).toEqual({ shops: 2, failedShops: 1 });
    expect(seen).toEqual(["a", "c"]);
  });
});
