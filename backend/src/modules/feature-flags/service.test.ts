import { describe, expect, it } from "vitest";
import type { FlagRow } from "@chatdukan/shared";
import type { Queryable, TxRunner } from "../../db/pool.js";
import { createFeatureFlagsService, pgFlagsRepo, type FlagsRepo } from "./service.js";

const SHOP = "11111111-1111-4111-8111-111111111111";
const tx = (): TxRunner => {
  const q = {} as Queryable;
  const run = <T>(_s: unknown, fn: (q: Queryable) => Promise<T>) => fn(q);
  return {
    inUserTx: (_u, fn) => fn(q),
    inShopTx: (_u, _s, fn) => fn(q),
    inJobTx: run,
    inAgentTx: run,
  };
};
const rowsA: FlagRow[] = [
  { flag_key: "country.enabled", scope: "country", scope_value: "PK", enabled: true },
];

describe("feature flags service", () => {
  it("answers from the rows and keeps them for the ttl (one read for many questions)", async () => {
    let reads = 0;
    let t = 0;
    const repo: FlagsRepo = { readAll: async () => (reads++, rowsA) };
    const s = createFeatureFlagsService({ tx: tx(), repo, ttlMs: 1000, now: () => t });
    expect(await s.isEnabled("country.enabled", { country: "PK" })).toBe(true);
    expect(await s.isEnabled("country.enabled", { country: "IN" })).toBe(false);
    expect(reads).toBe(1);
    t = 1500;
    await s.isEnabled("country.enabled", { country: "PK" });
    expect(reads).toBe(2);
  });
  it("many questions at the same moment share one read", async () => {
    let reads = 0;
    const repo: FlagsRepo = { readAll: async () => (reads++, await Promise.resolve(rowsA)) };
    const s = createFeatureFlagsService({ tx: tx(), repo });
    await Promise.all([
      s.check("country.enabled"),
      s.check("country.enabled"),
      s.check("ai.merchant_assistant.enabled", { shopId: SHOP }),
    ]);
    expect(reads).toBe(1);
  });
  it("a failed read uses the older rows for a while, then goes up; with no older rows it goes up at once", async () => {
    let fail = false;
    let t = 0;
    const repo: FlagsRepo = {
      readAll: async () => {
        if (fail) throw new Error("db down");
        return rowsA;
      },
    };
    const s = createFeatureFlagsService({
      tx: tx(),
      repo,
      ttlMs: 1000,
      staleMs: 5000,
      now: () => t,
    });
    await s.check("country.enabled");
    fail = true;
    t = 2000;
    expect((await s.check("country.enabled", { country: "PK" })).enabled).toBe(true);
    t = 9000;
    await expect(s.check("country.enabled")).rejects.toThrow("db down");
    const fresh = createFeatureFlagsService({ tx: tx(), repo });
    await expect(fresh.check("country.enabled")).rejects.toThrow("db down");
  });
  it("refresh makes the next question read again", async () => {
    let reads = 0;
    const repo: FlagsRepo = { readAll: async () => (reads++, rowsA) };
    const s = createFeatureFlagsService({ tx: tx(), repo });
    await s.check("country.enabled");
    s.refresh();
    await s.check("country.enabled");
    expect(reads).toBe(2);
  });
  it("the database reader skips a row the schema does not accept and asks only the one function", async () => {
    const asked: string[] = [];
    const q = {
      query: async (text: string) => (
        asked.push(text),
        {
          rows: [
            { flag_key: "a.b", scope: "global", scope_value: null, enabled: true },
            { flag_key: "a.b", scope: "planet", scope_value: null, enabled: true },
          ],
          rowCount: 2,
        }
      ),
    } as unknown as Queryable;
    const out = await pgFlagsRepo.readAll(q);
    expect(out).toHaveLength(1);
    expect(asked).toEqual([
      "select flag_key, scope, scope_value, enabled from private.feature_flags_read()",
    ]);
  });
});
