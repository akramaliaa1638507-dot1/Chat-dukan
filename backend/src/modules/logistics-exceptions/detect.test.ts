import { describe, expect, it } from "vitest";
import type { TxRunner } from "../../db/pool.js";
import { runExceptionDetection } from "./detect.js";

const now = new Date("2026-12-25T00:00:00Z");
const row = { id: "d1", status: "in_transit", addressIncomplete: false, failureReason: null, failedTimes: 0, lastNewsAt: new Date("2026-12-01T00:00:00Z"), courierStatuses: [], bookingUnknown: false };

describe("exception detection", () => {
  it("applies the rules to each delivery and goes on after a failing shop", async () => {
    const applied: unknown[] = [];
    const tx = { inJobTx: async (_s: string | null, fn: (q: unknown) => Promise<unknown>) => fn({}) } as unknown as TxRunner;
    const out = await runExceptionDetection(
      {
        tx,
        now: () => now,
        listShopIds: async () => ["bad", "good"],
        repo: {
          candidates: async (_q, shop) => {
            if (shop === "bad") throw new Error("no");
            return [row];
          },
          apply: async (_q, shop, id, kinds) => void applied.push([shop, id, kinds]),
        },
      },
      { signal: new AbortController().signal, logger: { error: () => undefined } },
    );
    expect(out).toEqual({ deliveries: 1, failedShops: 1 });
    expect(applied).toEqual([["good", "d1", ["unusual_delay"]]]);
  });
});
