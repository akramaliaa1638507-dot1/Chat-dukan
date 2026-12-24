import { describe, expect, it } from "vitest";
import { pgGatewayPorts } from "./sql-ports.js";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import type { AiCallContext, RunRecord } from "./types.js";

const AGENT = "11111111-1111-4111-8111-111111111111";
const SHOP = "22222222-2222-4222-8222-222222222222";
const ctx: AiCallContext = {
  scope: "shop",
  agentKind: "customer_chat",
  agentId: AGENT,
  shopId: SHOP,
  correlationId: "c1",
};

type Call = { sql: string; values: unknown[] | undefined; shop: string | null };
function fakeTx(answer: (sql: string) => unknown): { tx: TxRunner; calls: Call[] } {
  const calls: Call[] = [];
  const run = async <T>(shop: string | null, fn: (q: Queryable) => Promise<T>): Promise<T> => {
    const q: Queryable = {
      query: async (sql: string, values?: unknown[]) => {
        calls.push({ sql, values, shop });
        const v = answer(sql);
        if (v instanceof Error) throw v;
        return { rows: v === undefined ? [] : ([v] as never[]), rowCount: v === undefined ? 0 : 1 };
      },
    };
    return fn(q);
  };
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

describe("pgGatewayPorts", () => {
  it("the kill switch answers true (blocked) on a database error and when the environment blocks", async () => {
    const { tx } = fakeTx(() => new Error("db down"));
    expect(await pgGatewayPorts({ tx, disabledScopes: [] }).isBlocked(ctx)).toBe(true);
    const ok = fakeTx(() => ({ blocked: false }));
    expect(await pgGatewayPorts({ tx: ok.tx, disabledScopes: [] }).isBlocked(ctx)).toBe(false);
    expect(await pgGatewayPorts({ tx: ok.tx, disabledScopes: ["shops"] }).isBlocked(ctx)).toBe(
      true,
    );
    expect(ok.calls.every((c) => c.shop === SHOP)).toBe(true);
  });

  it("the budget reads one function in the shop's own transaction and fails closed on anything odd", async () => {
    const good = fakeTx(() => ({ b: { allowed: true, currency: "PKR" } }));
    expect(await pgGatewayPorts({ tx: good.tx, disabledScopes: [] }).budget(ctx)).toEqual({
      allowed: true,
      currency: "PKR",
    });
    expect(good.calls[0]).toMatchObject({ shop: SHOP, values: [SHOP, "customer_chat"] });
    for (const answer of [
      () => new Error("db"),
      () => ({ b: null }),
      () => ({ b: { allowed: "yes", currency: "PKR" } }),
      () => undefined,
    ]) {
      expect(
        await pgGatewayPorts({ tx: fakeTx(answer).tx, disabledScopes: [] }).budget(ctx),
      ).toEqual({ allowed: false, currency: null });
    }
    // A platform context never reaches the shop function (the platform path is tested in sql-ports.platform.test.ts); an answer without the agent check is refused.
    expect(
      await pgGatewayPorts({ tx: good.tx, disabledScopes: [] }).budget({
        ...ctx,
        scope: "platform",
        shopId: null,
      }),
    ).toEqual({ allowed: false, currency: null });
  });

  it("a route and a price are parsed and mapped; a bad answer is null", async () => {
    const route = {
      primary: { provider: "openai", model: "m1" },
      fallback: null,
      allowed_kinds: ["customer_chat"],
      needs_vision: false,
    };
    const { tx, calls } = fakeTx((sql) =>
      sql.includes("ai_get_route")
        ? { r: route }
        : { p: { input_per_million_micro: 5, output_per_million_micro: 7, currency: "USD" } },
    );
    const ports = pgGatewayPorts({ tx, disabledScopes: [] });
    expect(await ports.getRoute("r")).toEqual({
      primary: { provider: "openai", model: "m1" },
      fallback: null,
      allowedKinds: ["customer_chat"],
      needsVision: false,
    });
    expect(await ports.getPrice("openai", "m1")).toEqual({
      inputPerMillionMicro: 5,
      outputPerMillionMicro: 7,
      currency: "USD",
    });
    expect(calls.every((c) => c.shop === null)).toBe(true);
    const bad = pgGatewayPorts({
      tx: fakeTx(() => ({
        r: { primary: { provider: "mystery", model: "x" } },
        p: { currency: "USD" },
      })).tx,
      disabledScopes: [],
    });
    expect(await bad.getRoute("r")).toBeNull();
    expect(await bad.getPrice("openai", "m1")).toBeNull();
    const none = pgGatewayPorts({
      tx: fakeTx(() => ({ r: null, p: null })).tx,
      disabledScopes: [],
    });
    expect(await none.getRoute("r")).toBeNull();
    expect(await none.getPrice("openai", "m1")).toBeNull();
  });

  it("a run row is one insert with codes and numbers in the shop's transaction, and nothing without a shop", async () => {
    const { tx, calls } = fakeTx(() => undefined);
    const ports = pgGatewayPorts({ tx, disabledScopes: [] });
    const rec: RunRecord = {
      correlationId: "c1",
      scope: "shop",
      agentKind: "customer_chat",
      agentId: AGENT,
      shopId: SHOP,
      route: "r",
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
    await ports.recordRun(rec);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.sql).toMatch(/insert into public\.ai_runs/);
    expect(calls[0]!.shop).toBe(SHOP);
    expect(calls[0]!.values).toHaveLength(21);
    await expect(ports.recordRun({ ...rec, shopId: null })).rejects.toThrow();
  });
});
