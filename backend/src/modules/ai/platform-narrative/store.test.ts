import { describe, expect, it } from "vitest";
import { createReportStore } from "./store.js";
import { tables } from "./fixtures.test-support.js";
import type { Queryable, TxRunner } from "../../../db/pool.js";

// Phase 94: the report store calls two worker-only functions in a job transaction with no shop.
const AGENT = "33333333-3333-4333-8333-333333333333";
const ID = "44444444-4444-4444-8444-444444444444";
type Call = { sql: string; values: unknown[] | undefined; shop: string | null };
function fakeTx(answer: () => unknown) {
  const calls: Call[] = [];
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
    inJobTx: async <T>(shop: string | null, fn: (q: Queryable) => Promise<T>): Promise<T> =>
      fn({
        query: async (sql: string, values?: unknown[]) => {
          calls.push({ sql, values, shop });
          const v = answer();
          if (v instanceof Error) throw v;
          return {
            rows: v === undefined ? [] : ([v] as never[]),
            rowCount: v === undefined ? 0 : 1,
          };
        },
      }),
  };
  return { tx, calls };
}

describe("createReportStore", () => {
  it("storeReport calls store_platform_report with the figures as JSON, no shop, and maps the answer", async () => {
    const t = fakeTx(() => ({ report_id: ID, created: true }));
    const out = await createReportStore(t.tx).storeReport(
      "ai_cost",
      { start: "2026-12-01", end: "2026-12-07" },
      tables(),
      AGENT,
    );
    expect(out).toEqual({ reportId: ID, created: true });
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]!.shop).toBeNull();
    expect(t.calls[0]!.sql).toMatch(/private\.store_platform_report\(/);
    expect(t.calls[0]!.values![0]).toBe("ai_cost");
    expect(JSON.parse(t.calls[0]!.values![3] as string)).toMatchObject({
      version: 1,
      kind: "ai_cost",
    });
    expect(t.calls[0]!.values![4]).toBe(AGENT);
  });
  it("a found report (created false) is returned as it is", async () => {
    const t = fakeTx(() => ({ report_id: ID, created: false }));
    expect(
      await createReportStore(t.tx).storeReport(
        "ai_cost",
        { start: "a", end: "b" },
        tables(),
        AGENT,
      ),
    ).toEqual({ reportId: ID, created: false });
  });
  it("throws on an odd answer, no row and a database error", async () => {
    for (const answer of [
      () => ({ report_id: "nope", created: true }),
      () => ({ created: true }),
      () => undefined,
      () => new Error("db"),
    ]) {
      await expect(
        createReportStore(fakeTx(answer).tx).storeReport(
          "ai_cost",
          { start: "a", end: "b" },
          tables(),
          AGENT,
        ),
      ).rejects.toThrow();
    }
  });
  it("finishReport calls finish_platform_report with the text and CHECKED true, no shop", async () => {
    const t = fakeTx(() => undefined);
    await createReportStore(t.tx).finishReport(ID, "All quiet.");
    expect(t.calls[0]!.sql).toMatch(
      /select private\.finish_platform_report\(\$1::uuid, \$2, true\)/,
    );
    expect(t.calls[0]!.values).toEqual([ID, "All quiet."]);
    expect(t.calls[0]!.shop).toBeNull();
  });
  it("finishReport throws when the database refuses (the report is gone or already has a narrative)", async () => {
    await expect(
      createReportStore(fakeTx(() => new Error("CD066")).tx).finishReport(ID, "x"),
    ).rejects.toThrow();
  });
});
