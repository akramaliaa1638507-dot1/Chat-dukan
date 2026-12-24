import { describe, expect, it } from "vitest";
import {
  DELIVER_DAYS,
  DELIVER_LIMIT,
  createPlatformJobRepo,
  createRoleScopedSource,
} from "./repo.js";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import { tables } from "../platform-narrative/fixtures.test-support.js";

// Phase 95: the database side of the report job, with a fake transaction runner that records every statement and the shop of its transaction.
type Call = { tx: number; shop: string | null; sql: string; values: unknown[] | undefined };
function fakeTx(answer: (sql: string) => unknown[] = () => []) {
  const calls: Call[] = [];
  let n = 0;
  const run = async <T>(shop: string | null, fn: (q: Queryable) => Promise<T>): Promise<T> => {
    const id = (n += 1);
    return fn({
      query: async (sql: string, values?: unknown[]) => {
        calls.push({ tx: id, shop, sql, values });
        const rows = answer(sql);
        return { rows: rows as never[], rowCount: rows.length };
      },
    });
  };
  const tx: TxRunner = {
    inUserTx: () => {
      throw new Error("not used");
    },
    inShopTx: () => {
      throw new Error("not used");
    },
    inAgentTx: () => {
      throw new Error("not used");
    },
    inJobTx: run,
  };
  return { tx, calls };
}
const ID = "44444444-4444-4444-8444-444444444444";
const AGENT = "33333333-3333-4333-8333-333333333333";

describe("createPlatformJobRepo", () => {
  it("agentId: one call, no shop, the id or null", async () => {
    const a = fakeTx(() => [{ id: AGENT }]);
    expect(await createPlatformJobRepo(a.tx).agentId()).toBe(AGENT);
    expect(a.calls[0]!.sql).toContain("private.platform_report_agent()");
    expect(a.calls[0]!.shop).toBeNull();
    expect(await createPlatformJobRepo(fakeTx(() => [{ id: null }]).tx).agentId()).toBeNull();
    expect(await createPlatformJobRepo(fakeTx(() => []).tx).agentId()).toBeNull();
  });
  it("toDeliver: asks for the window and the limit, and maps and checks every row", async () => {
    const row = {
      report_id: ID,
      kind: "ai_cost",
      period_start: "2026-12-07",
      period_end: "2026-12-07",
      tables: tables(),
      narrative: "ok",
      narrative_checked: true,
      created_at: "2026-12-08 05:30:00+00",
    };
    const a = fakeTx(() => [row]);
    const out = await createPlatformJobRepo(a.tx).toDeliver();
    expect(a.calls[0]!.sql).toContain("private.platform_reports_to_deliver($1, $2)");
    expect(a.calls[0]!.values).toEqual([DELIVER_DAYS, DELIVER_LIMIT]);
    expect(out).toEqual([
      {
        reportId: ID,
        kind: "ai_cost",
        period: { start: "2026-12-07", end: "2026-12-07" },
        tables: tables(),
        narrative: "ok",
        narrativeChecked: true,
        createdAt: "2026-12-08 05:30:00+00",
      },
    ]);
  });
  it("toDeliver: a row that does not look like a report is an error, not a half report", async () => {
    for (const bad of [
      { report_id: "nope" },
      { report_id: ID, kind: "other" },
      {
        report_id: ID,
        kind: "ai_cost",
        period_start: "a",
        period_end: "b",
        tables: { version: 2 },
        narrative: null,
        narrative_checked: false,
        created_at: "x",
      },
    ]) {
      await expect(createPlatformJobRepo(fakeTx(() => [bad]).tx).toDeliver()).rejects.toThrow();
    }
  });
  it("markDelivered: the worker-only function with the report id", async () => {
    const a = fakeTx();
    await createPlatformJobRepo(a.tx).markDelivered(ID);
    expect(a.calls[0]!.sql).toContain("private.mark_platform_report_delivered($1::uuid)");
    expect(a.calls[0]!.values).toEqual([ID]);
  });
  it("purge: both 12 month purges in one transaction, counts returned", async () => {
    const a = fakeTx((sql) => [{ n: sql.includes("platform_reports") ? 3 : 7 }]);
    expect(await createPlatformJobRepo(a.tx).purge()).toEqual({ reports: 3, runs: 7 });
    expect(new Set(a.calls.map((c) => c.tx)).size).toBe(1);
    expect(a.calls.map((c) => c.sql.match(/private\.(\w+)\(/)![1])).toEqual([
      "purge_platform_reports",
      "purge_platform_ai_runs",
    ]);
  });
  it("every call is a job transaction with no shop", async () => {
    const a = fakeTx((sql) =>
      sql.includes("purge") ? [{ n: 0 }] : sql.includes("agent") ? [{ id: null }] : [],
    );
    const r = createPlatformJobRepo(a.tx);
    await r.agentId();
    await r.toDeliver();
    await r.markDelivered(ID);
    await r.purge();
    expect(a.calls.every((c) => c.shop === null)).toBe(true);
  });
});

describe("createRoleScopedSource", () => {
  it("every read is its own transaction, and the first statement of it switches to the platform AI role", async () => {
    const a = fakeTx();
    const s = createRoleScopedSource(a.tx);
    const p = { start: "2026-12-07", end: "2026-12-07" };
    await s.aiUsageDaily(p);
    await s.aiCostByShopDaily(p);
    await s.agentRunsDaily(p);
    await s.budgetsState();
    await s.killSwitchesState();
    await s.jobQueueState();
    await s.webhookEventState();
    await s.costEntriesCurrent(p);
    const txs = [...new Set(a.calls.map((c) => c.tx))];
    expect(txs).toHaveLength(8);
    for (const id of txs) {
      const mine = a.calls.filter((c) => c.tx === id);
      expect(mine[0]!.sql).toBe("set local role app_platform_ai");
      expect(mine).toHaveLength(2);
      expect(mine[1]!.sql).toMatch(/platform_ops\./);
      expect(mine.every((c) => c.shop === null)).toBe(true);
    }
  });
  it("a failed role switch stops the read: nothing is read with the rights of the worker", async () => {
    const calls: string[] = [];
    const tx: TxRunner = {
      inUserTx: () => {
        throw new Error("x");
      },
      inShopTx: () => {
        throw new Error("x");
      },
      inAgentTx: () => {
        throw new Error("x");
      },
      inJobTx: async <T>(_s: string | null, fn: (q: Queryable) => Promise<T>): Promise<T> =>
        fn({
          query: async (sql: string) => {
            calls.push(sql);
            if (sql.startsWith("set local role")) throw new Error("no such role");
            return { rows: [], rowCount: 0 };
          },
        }),
    };
    await expect(createRoleScopedSource(tx).budgetsState()).rejects.toThrow("no such role");
    expect(calls).toEqual(["set local role app_platform_ai"]);
  });
});
