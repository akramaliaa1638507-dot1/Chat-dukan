import { describe, expect, it } from "vitest";
import { pgGatewayPorts } from "./sql-ports.js";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import type { AiCallContext, RunRecord } from "./types.js";

// Phase 93: the SQL ports for a platform call. No shop anywhere, only the three worker-only functions of migrations 41 and 42.
const AGENT = "33333333-3333-4333-8333-333333333333";
const ctx: AiCallContext = {
  scope: "platform",
  agentKind: "company_assistant",
  agentId: AGENT,
  shopId: null,
  correlationId: "report-1",
};

type Call = { sql: string; values: unknown[] | undefined; shop: string | null };
function fakeTx(answer: (sql: string) => unknown) {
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
          const v = answer(sql);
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
const ports = (tx: TxRunner) => pgGatewayPorts({ tx, disabledScopes: [] });
const rec: RunRecord = {
  correlationId: "report-1",
  scope: "platform",
  agentKind: "company_assistant",
  agentId: AGENT,
  shopId: null,
  route: "report_narrative",
  status: "ok",
  provider: "openai",
  model: "m1",
  routeUsed: "primary",
  attempts: 1,
  inputTokens: 10,
  outputTokens: 5,
  costMicro: 3,
  currency: "USD",
  durationMs: 40,
  errorReason: null,
  sharedPromptId: null,
  shopPromptId: null,
  isRepair: false,
};

describe("pgGatewayPorts: the platform budget", () => {
  it("one query with no shop: the platform budget check and the agent check together; allowed only when both agree", async () => {
    const good = fakeTx(() => ({
      b: { allowed: true, currency: "USD" },
      l: { max_run: "400", remaining: "900" },
    }));
    expect(await ports(good.tx).budget(ctx)).toEqual({ allowed: true, currency: "USD" });
    expect(good.calls).toHaveLength(1);
    expect(good.calls[0]).toMatchObject({ shop: null, values: ["company_assistant", AGENT] });
    expect(good.calls[0]!.sql).toMatch(/private\.ai_platform_budget_check/);
    expect(good.calls[0]!.sql).toMatch(/private\.ai_platform_limits/);
    expect(good.calls[0]!.sql).not.toMatch(/\b(insert|update|delete)\b/i);
  });
  it("refuses on a budget that says no, an agent the database does not know (null limits), an odd answer and an error", async () => {
    const refused = { allowed: false, currency: null };
    for (const answer of [
      () => ({ b: { allowed: false, currency: "USD" }, l: { max_run: 1, remaining: 1 } }),
      () => ({ b: { allowed: true, currency: "USD" }, l: null }),
      () => ({ b: { allowed: true, currency: "USD" } }),
      () => ({ b: null, l: { max_run: 1, remaining: 1 } }),
      () => ({ b: { allowed: "yes", currency: "USD" }, l: { max_run: 1, remaining: 1 } }),
      () => new Error("db"),
      () => undefined,
    ]) {
      expect(await ports(fakeTx(answer).tx).budget(ctx)).toEqual(refused);
    }
  });
});

describe("pgGatewayPorts: the platform limits", () => {
  it("reads one definer function with the agent id, turns bigints into numbers and keeps nulls", async () => {
    const t = fakeTx(() => ({ l: { max_run: "400", remaining: "900" } }));
    expect(await ports(t.tx).limits!(ctx)).toEqual({ maxRunMicros: 400, remainingMicros: 900 });
    expect(t.calls[0]).toMatchObject({ shop: null, values: [AGENT] });
    expect(t.calls[0]!.sql).toMatch(/private\.ai_platform_limits/);
    expect(
      await ports(fakeTx(() => ({ l: { max_run: null, remaining: null } })).tx).limits!(ctx),
    ).toEqual({ maxRunMicros: null, remainingMicros: null });
  });
  it("throws when the agent is refused (null), on an odd number, on an error and on no row, so the gateway refuses the call", async () => {
    for (const answer of [
      () => ({ l: null }),
      () => ({}),
      () => ({ l: { max_run: 1.5, remaining: 1 } }),
      () => ({ l: { max_run: "abc", remaining: 1 } }),
      () => new Error("db"),
      () => undefined,
    ]) {
      await expect(ports(fakeTx(answer).tx).limits!(ctx)).rejects.toThrow();
    }
  });
});

describe("pgGatewayPorts: the platform run record", () => {
  it("is one call of the worker-only function with codes and numbers, no shop, no table insert", async () => {
    const t = fakeTx(() => undefined);
    await ports(t.tx).recordRun(rec);
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]!.sql).toMatch(/select private\.record_platform_ai_run\(/);
    expect(t.calls[0]!.sql).not.toMatch(/insert into/i);
    expect(t.calls[0]!.shop).toBeNull();
    expect(t.calls[0]!.values).toHaveLength(14);
    expect(t.calls[0]!.values![1]).toBe(AGENT);
  });
  it("cuts the correlation id to 100 characters, the route to 64 and the reason to 64 (the table checks them)", async () => {
    const t = fakeTx(() => undefined);
    await ports(t.tx).recordRun({
      ...rec,
      correlationId: "c".repeat(150),
      route: "r".repeat(90),
      status: "provider_failed",
      errorReason: "e".repeat(80),
    });
    const v = t.calls[0]!.values as string[];
    expect(v[0]).toHaveLength(100);
    expect(v[2]).toHaveLength(64);
    expect(v[13]).toHaveLength(64);
  });
  it("a platform record that names a shop is refused, and a database error is thrown (the gateway ignores it, as for a shop)", async () => {
    await expect(
      ports(fakeTx(() => undefined).tx).recordRun({
        ...rec,
        shopId: "22222222-2222-4222-8222-222222222222",
      }),
    ).rejects.toThrow();
    await expect(
      ports(fakeTx(() => new Error("agent refused")).tx).recordRun(rec),
    ).rejects.toThrow();
  });
  it("a shop record still goes to ai_runs and never to the platform function", async () => {
    const t = fakeTx(() => undefined);
    await ports(t.tx).recordRun({
      ...rec,
      scope: "shop",
      agentKind: "customer_chat",
      shopId: "22222222-2222-4222-8222-222222222222",
    });
    expect(t.calls[0]!.sql).toMatch(/insert into public\.ai_runs/);
    expect(t.calls[0]!.sql).not.toMatch(/platform/);
  });
});
