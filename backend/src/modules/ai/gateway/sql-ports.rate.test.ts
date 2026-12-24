import { describe, expect, it } from "vitest";
import { pgGatewayPorts, DEFAULT_CALL_RATES, AUTO_PAUSE_REASON } from "./sql-ports.js";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import type { AiCallContext } from "./types.js";

// Phase 33-2B-1: the SQL port `rate`.
const SHOP = "22222222-2222-4222-8222-222222222222";
const CONV = "33333333-3333-4333-8333-333333333333";
const ctx: AiCallContext = {
  scope: "shop",
  agentKind: "customer_chat",
  agentId: "11111111-1111-4111-8111-111111111111",
  shopId: SHOP,
  correlationId: "c1",
  conversationId: CONV,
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
const ports = (
  a: () => unknown,
  rates = { shopPerMinute: 10, conversationPerHour: 5, pauseAfterRefusals: 3 },
) => pgGatewayPorts({ tx: fakeTx(a).tx, disabledScopes: [], rates });

describe("pgGatewayPorts.rate", () => {
  it("reads in the shop's own transaction with the shop and the conversation, and only reads", async () => {
    const { tx, calls } = fakeTx(() => ({
      recent_refusals: 0,
      shop_calls: "1",
      conversation_calls: "1",
    }));
    expect(await pgGatewayPorts({ tx, disabledScopes: [] }).rate!(ctx)).toEqual({
      allowed: true,
      reason: null,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ shop: SHOP, values: [SHOP, CONV] });
    expect(calls[0]!.sql).not.toMatch(/\b(insert|update|delete)\b/i);
    expect(calls[0]!.sql).toMatch(/'ok', 'provider_failed', 'bad_output'/);
  });
  it("passes null when the call has no conversation", async () => {
    const { tx, calls } = fakeTx(() => ({
      recent_refusals: 0,
      shop_calls: 0,
      conversation_calls: 0,
    }));
    await pgGatewayPorts({ tx, disabledScopes: [] }).rate!({ ...ctx, conversationId: undefined });
    expect(calls[0]!.values).toEqual([SHOP, null]);
  });
  it("the shop limit and the conversation limit are at 'count reaches the limit'", async () => {
    expect(
      await ports(() => ({ recent_refusals: 0, shop_calls: "9", conversation_calls: "4" })).rate!(
        ctx,
      ),
    ).toEqual({ allowed: true, reason: null });
    expect(
      await ports(() => ({ recent_refusals: 0, shop_calls: "10", conversation_calls: "0" })).rate!(
        ctx,
      ),
    ).toEqual({ allowed: false, reason: "shop_rate", pause: false });
    expect(
      await ports(() => ({ recent_refusals: 0, shop_calls: "0", conversation_calls: "5" })).rate!(
        ctx,
      ),
    ).toEqual({ allowed: false, reason: "conversation_rate", pause: false });
    expect(
      await ports(() => ({ recent_refusals: 0, shop_calls: 10, conversation_calls: 5 })).rate!(ctx),
    ).toMatchObject({ reason: "shop_rate" });
  });
  it("the defaults are 120 a minute for a shop, 40 an hour for a conversation and a pause after 50 refusals", () => {
    expect(DEFAULT_CALL_RATES).toEqual({
      shopPerMinute: 120,
      conversationPerHour: 40,
      pauseAfterRefusals: 50,
    });
  });
  it("throws on an error, an odd answer, no row and a call without a shop (the gateway then refuses)", async () => {
    for (const a of [
      () => new Error("db"),
      () => ({ recent_refusals: 0, shop_calls: "x", conversation_calls: 1 }),
      () => ({ recent_refusals: 0, shop_calls: null, conversation_calls: 1 }),
      () => undefined,
    ]) {
      await expect(ports(a).rate!(ctx)).rejects.toThrow();
    }
    await expect(
      ports(() => ({})).rate!({ ...ctx, scope: "platform", shopId: null }),
    ).rejects.toThrow();
  });
});

describe("pgGatewayPorts.rate: pause answer (33-2B-2)", () => {
  it("asks for a pause when the refusals of the last 10 minutes reach the number, only on a refusal", async () => {
    expect(
      await ports(() => ({ recent_refusals: "3", shop_calls: "10", conversation_calls: "0" }))
        .rate!(ctx),
    ).toEqual({ allowed: false, reason: "shop_rate", pause: true });
    expect(
      await ports(() => ({ recent_refusals: "2", shop_calls: "10", conversation_calls: "0" }))
        .rate!(ctx),
    ).toEqual({ allowed: false, reason: "shop_rate", pause: false });
    expect(
      await ports(() => ({ recent_refusals: "9", shop_calls: "0", conversation_calls: "5" })).rate!(
        ctx,
      ),
    ).toEqual({ allowed: false, reason: "conversation_rate", pause: true });
    expect(
      await ports(() => ({ recent_refusals: "9", shop_calls: "0", conversation_calls: "0" })).rate!(
        ctx,
      ),
    ).toEqual({ allowed: true, reason: null });
  });
  it("0 turns the automatic pause off", async () => {
    const p = ports(() => ({ recent_refusals: "999", shop_calls: "10", conversation_calls: "0" }), {
      shopPerMinute: 10,
      conversationPerHour: 5,
      pauseAfterRefusals: 0,
    });
    expect(await p.rate!(ctx)).toEqual({ allowed: false, reason: "shop_rate", pause: false });
  });
  it("a missing refusal count throws", async () => {
    await expect(
      ports(() => ({ recent_refusals: null, shop_calls: 1, conversation_calls: 1 })).rate!(ctx),
    ).rejects.toThrow();
  });
});

describe("pgGatewayPorts.pause", () => {
  it("writes one switch row in the shop's own transaction: ON only, for this agent kind, with the fixed reason, and touches nothing but a released switch", async () => {
    const { tx, calls } = fakeTx(() => ({}));
    await pgGatewayPorts({ tx, disabledScopes: [] }).pause!(ctx);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      shop: SHOP,
      values: [SHOP, "customer_chat", AUTO_PAUSE_REASON],
    });
    const sql = calls[0]!.sql;
    expect(sql).toMatch(/insert into public\.ai_kill_switches/);
    expect(sql).toMatch(/'blocked'/);
    expect(sql).not.toMatch(/'released'\s*,|state = 'released'\s*,|set state = 'released'/);
    expect(sql).toMatch(/where public\.ai_kill_switches\.state = 'released'/);
    expect(sql).not.toMatch(/\bdelete\b/i);
  });
  it("the reason is short and starts with auto_pause", () => {
    expect(AUTO_PAUSE_REASON.startsWith("auto_pause:")).toBe(true);
    expect(AUTO_PAUSE_REASON.length).toBeLessThanOrEqual(500);
  });
  it("throws without a shop and on a database error", async () => {
    await expect(
      pgGatewayPorts({ tx: fakeTx(() => ({})).tx, disabledScopes: [] }).pause!({
        ...ctx,
        scope: "platform",
        shopId: null,
      }),
    ).rejects.toThrow();
    await expect(
      pgGatewayPorts({ tx: fakeTx(() => new Error("db")).tx, disabledScopes: [] }).pause!(ctx),
    ).rejects.toThrow();
  });
});
