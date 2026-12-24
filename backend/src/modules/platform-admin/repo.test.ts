import { describe, expect, it } from "vitest";
import { createPlatformAdminRepo } from "./repo.js";
import type { Queryable, TxRunner } from "../../db/pool.js";

// Phase 96: the repo calls the functions of migration 44 inside a transaction of the SIGNED-IN PERSON, and maps and checks the rows.
const U = "11111111-1111-4111-8111-111111111111";
const ID = "44444444-4444-4444-8444-444444444444";
type Call = { user: string; sql: string; values: unknown[] | undefined };
function fakeTx(answer: () => unknown[]) {
  const calls: Call[] = [];
  const tx: TxRunner = {
    inShopTx: () => {
      throw new Error("no shop here");
    },
    inJobTx: () => {
      throw new Error("no job here");
    },
    inAgentTx: () => {
      throw new Error("no agent here");
    },
    inUserTx: async <T>(user: string, fn: (q: Queryable) => Promise<T>): Promise<T> =>
      fn({
        query: async (sql: string, values?: unknown[]) => {
          calls.push({ user, sql, values });
          const rows = answer();
          return { rows: rows as never[], rowCount: rows.length };
        },
      }),
  };
  return { tx, calls };
}
const cost = {
  entry_id: ID,
  period_month: "2026-12-01",
  category: "hosting",
  vendor: "Railway",
  amount_minor: "2500",
  currency: "USD",
  note: null,
  entered_by: U,
  entered_at: "2026-12-05T10:00:00Z",
  superseded_by: null,
};
const input = {
  month: "2026-12-01",
  category: "hosting" as const,
  vendor: "Railway",
  amountMinor: 2500,
  currency: "USD",
  note: null,
};

describe("createPlatformAdminRepo", () => {
  it("every call is a transaction of the person, with one function of migration 44", async () => {
    const t = fakeTx(() => [{ role: "finance", id: ID }]);
    const r = createPlatformAdminRepo(t.tx);
    expect(await r.role(U)).toBe("finance");
    await r.enterCost(U, input);
    await r.correctCost(U, ID, input);
    expect(t.calls.every((c) => c.user === U)).toBe(true);
    expect(t.calls.map((c) => c.sql.match(/private\.(\w+)\(/)![1])).toEqual([
      "platform_admin_role",
      "admin_enter_platform_cost",
      "admin_correct_platform_cost",
    ]);
    expect(t.calls[1]!.values).toEqual(["2026-12-01", "hosting", "Railway", 2500, "USD", null]);
    expect(t.calls[2]!.values![0]).toBe(ID);
  });
  it("costs: the amount comes back as a safe number, never a rounded one", async () => {
    const out = await createPlatformAdminRepo(fakeTx(() => [cost]).tx).listCosts(U, {
      month: null,
      includeOld: false,
    });
    expect(out[0]).toMatchObject({ id: ID, amountMinor: 2500, enteredBy: U, supersededBy: null });
    await expect(
      createPlatformAdminRepo(
        fakeTx(() => [{ ...cost, amount_minor: "99999999999999999999" }]).tx,
      ).listCosts(U, { month: null, includeOld: false }),
    ).rejects.toThrow();
  });
  it("reports: rows are checked, an odd row is an error", async () => {
    const row = {
      report_id: ID,
      kind: "ai_cost",
      period_start: "2026-12-07",
      period_end: "2026-12-07",
      has_narrative: true,
      narrative_checked: true,
      delivered_at: null,
      created_at: "2026-12-08T05:30:00Z",
    };
    expect(
      (
        await createPlatformAdminRepo(fakeTx(() => [row]).tx).listReports(U, {
          kind: null,
          limit: 30,
          before: null,
        })
      )[0],
    ).toMatchObject({ id: ID, hasNarrative: true, deliveredAt: null });
    await expect(
      createPlatformAdminRepo(fakeTx(() => [{ ...row, kind: "x" }]).tx).listReports(U, {
        kind: null,
        limit: 30,
        before: null,
      }),
    ).rejects.toThrow();
    await expect(createPlatformAdminRepo(fakeTx(() => []).tx).getReport(U, ID)).rejects.toThrow();
  });
});
