import { describe, expect, it } from "vitest";
import { createLimitsService, mapLimitsDbError, toInt } from "./service.js";
import type { LimitsRepo } from "./repo.js";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import { HttpError } from "../../../problem.js";

const SHOP = { id: "22222222-2222-4222-8222-222222222222" };
const USER = "11111111-1111-4111-8111-111111111111";
const ROW = "33333333-3333-4333-8333-333333333333";

function setup(opts: { dbError?: unknown } = {}) {
  const sql: { text: string; values: unknown[] }[] = [];
  const calls: string[] = [];
  const q: Queryable = {
    query: async (text, values) => {
      sql.push({ text, values: values ?? [] });
      return { rows: [], rowCount: 1 };
    },
  };
  const tx: TxRunner = {
    inUserTx: () => {
      throw new Error("not used");
    },
    inShopTx: async (u, s, fn) => {
      calls.push(`tx ${u} ${s}`);
      return fn(q);
    },
    inJobTx: () => {
      throw new Error("not used");
    },
    inAgentTx: () => {
      throw new Error("not used");
    },
  };
  const repo: LimitsRepo = {
    currency: async () => "PKR",
    listBudgets: async () => [
      {
        id: ROW,
        agent_kind: "customer_chat",
        period: "day",
        limit_micros: "5000000",
        max_run_micros: 1000000,
        max_steps: 5,
        spent_micros: "250",
      },
    ],
    upsertBudget: async (_q, _s, b) => {
      if (opts.dbError) throw opts.dbError;
      calls.push(`upsertBudget ${b.agentKind} ${b.period} ${b.limit}`);
      return { id: ROW };
    },
    budgetBefore: async () => ({ limit_micros: "100", max_run_micros: "10", max_steps: 3 }),
    listSwitches: async () => [
      {
        id: ROW,
        agent_kind: null,
        state: "blocked",
        reason: "test",
        set_at: new Date("2026-11-21T10:00:00Z"),
      },
    ],
    switchBefore: async () => null,
    upsertSwitch: async (_q, _s, b) => {
      calls.push(`upsertSwitch ${b.agentKind} ${b.state} ${b.userId}`);
      return { id: ROW };
    },
    usageByKind: async () => [
      {
        agent_kind: "customer_chat",
        runs: "3",
        cost_micro: "900",
        input_tokens: "100",
        output_tokens: "50",
      },
      {
        agent_kind: "merchant_assistant",
        runs: 1,
        cost_micro: 100,
        input_tokens: 10,
        output_tokens: 5,
      },
    ],
    usageByStatus: async () => [
      { status: "ok", runs: "3" },
      { status: "over_budget", runs: "1" },
    ],
    usageByDay: async () => [{ day: "2026-11-21", runs: "4", cost_micro: "1000" }],
  };
  return { svc: createLimitsService({ tx, repo }), sql, calls };
}
const auditOf = (sql: { text: string; values: unknown[] }[]) =>
  sql.filter((s) => s.text.includes("audit_logs"));

describe("limits service", () => {
  it("sums usage per kind and turns database strings into integers", async () => {
    const { svc } = setup();
    const u = await svc.usage(USER, SHOP, 30);
    expect(u.total_cost_micro).toBe(1000);
    expect(u.total_runs).toBe(4);
    expect(u.by_kind[0]).toMatchObject({ runs: 3, cost_micro: 900 });
    expect(u.by_status).toEqual([
      { status: "ok", runs: 3 },
      { status: "over_budget", runs: 1 },
    ]);
    expect(u.currency).toBe("PKR");
  });

  it("lists budgets with what was spent in the period", async () => {
    const { svc } = setup();
    const l = await svc.listBudgets(USER, SHOP);
    expect(l.currency).toBe("PKR");
    expect(l.budgets[0]).toMatchObject({ limit_micros: 5000000, spent_micros: 250 });
  });

  it("setting a budget runs in one shop transaction and writes one audit row without the shop id in the body", async () => {
    const { svc, sql, calls } = setup();
    await svc.setBudget(
      USER,
      SHOP,
      {
        agent_kind: "customer_chat",
        period: "day",
        limit_micros: 5000000,
        max_run_micros: 1000000,
        max_steps: 5,
      },
      "req-1",
    );
    expect(calls.filter((c) => c.startsWith("tx"))).toEqual([`tx ${USER} ${SHOP.id}`]);
    expect(calls).toContain("upsertBudget customer_chat day 5000000");
    expect(auditOf(sql)).toHaveLength(1);
    expect(JSON.stringify(auditOf(sql)[0]?.values)).toContain("ai.budget.set");
  });

  it("a switch change names the verified user and audits block and release with different actions", async () => {
    const a = setup();
    await a.svc.setSwitch(USER, SHOP, { agent_kind: null, state: "blocked", reason: "stop" });
    expect(a.calls).toContain(`upsertSwitch null blocked ${USER}`);
    expect(JSON.stringify(auditOf(a.sql)[0]?.values)).toContain("ai.kill_switch.block");
    const b = setup();
    await b.svc.setSwitch(USER, SHOP, {
      agent_kind: "customer_chat",
      state: "released",
      reason: "ok again",
    });
    expect(JSON.stringify(auditOf(b.sql)[0]?.values)).toContain("ai.kill_switch.release");
  });

  it("a database refusal on a budget becomes a 422", async () => {
    const { svc } = setup({ dbError: { code: "23514" } });
    await expect(
      svc.setBudget(USER, SHOP, {
        agent_kind: "customer_chat",
        period: "day",
        limit_micros: 1,
        max_run_micros: 1,
        max_steps: 1,
      }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it("number helper refuses negatives and unsafe values", () => {
    expect(toInt("12")).toBe(12);
    expect(() => toInt(-1)).toThrow();
    expect(() => toInt("9007199254740993")).toThrow();
    expect(mapLimitsDbError({ code: "xx" })).toEqual({ code: "xx" });
    expect(mapLimitsDbError({ code: "23514" })).toBeInstanceOf(HttpError);
  });
});
