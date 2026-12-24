import { describe, expect, it } from "vitest";
import { pgGatewayPorts } from "./sql-ports.js";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import type { AiCallContext } from "./types.js";

// Phase 33-2A: the SQL port `limits`.
const SHOP = "22222222-2222-4222-8222-222222222222";
const ctx: AiCallContext = {
  scope: "shop",
  agentKind: "customer_chat",
  agentId: "11111111-1111-4111-8111-111111111111",
  shopId: SHOP,
  correlationId: "c1",
};

function fakeTx(answer: () => unknown) {
  const calls: { sql: string; values: unknown[] | undefined; shop: string | null }[] = [];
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

describe("pgGatewayPorts.limits", () => {
  it("reads in the shop's own transaction with the shop and the agent kind, and turns bigints into numbers", async () => {
    const { tx, calls } = fakeTx(() => ({ max_run: "5000", remaining: "120000" }));
    expect(await pgGatewayPorts({ tx, disabledScopes: [] }).limits!(ctx)).toEqual({
      maxRunMicros: 5000,
      remainingMicros: 120000,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ shop: SHOP, values: [SHOP, "customer_chat"] });
    expect(calls[0]!.sql).toMatch(/from public\.ai_budgets/);
    expect(calls[0]!.sql).not.toMatch(/\b(insert|update|delete)\b/i);
  });
  it("a negative remainder becomes 0, and no rows give null", async () => {
    expect(
      await pgGatewayPorts({
        tx: fakeTx(() => ({ max_run: 1, remaining: "-50" })).tx,
        disabledScopes: [],
      }).limits!(ctx),
    ).toEqual({ maxRunMicros: 1, remainingMicros: 0 });
    expect(
      await pgGatewayPorts({
        tx: fakeTx(() => ({ max_run: null, remaining: null })).tx,
        disabledScopes: [],
      }).limits!(ctx),
    ).toEqual({ maxRunMicros: null, remainingMicros: null });
  });
  it("throws on a database error, an odd answer, no row and a call without a shop (the gateway then refuses)", async () => {
    for (const answer of [
      () => new Error("db"),
      () => ({ max_run: "abc", remaining: 1 }),
      () => ({ max_run: 1.5, remaining: 1 }),
      () => undefined,
    ]) {
      await expect(
        pgGatewayPorts({ tx: fakeTx(answer).tx, disabledScopes: [] }).limits!(ctx),
      ).rejects.toThrow();
    }
    await expect(
      pgGatewayPorts({ tx: fakeTx(() => ({})).tx, disabledScopes: [] }).limits!({
        ...ctx,
        scope: "platform",
        shopId: null,
      }),
    ).rejects.toThrow();
  });
});
