import { describe, expect, it } from "vitest";
import type { Queryable, TxRunner } from "../../../db/pool.js";
import { createPgToolExecutor, pgToolStore } from "./store.js";
import { ToolRegistry } from "./registry.js";
import { fakeTool } from "./test-tool.js";

// Phase 33A-2: the SQL of the real tool store and the executor wired to the transaction runner (fake database).
const SHOP = "11111111-1111-4111-8111-111111111111";
const AGENT = "22222222-2222-4222-8222-222222222222";
const RUN = "33333333-3333-4333-8333-333333333333";

function fakeDb(answers: Record<string, unknown[] | Error> = {}) {
  const calls: { text: string; values: unknown[] | undefined }[] = [];
  const q: Queryable = {
    query: async (text: string, values?: unknown[]) => {
      calls.push({ text, values });
      const key = Object.keys(answers).find((k) => text.includes(k));
      const a = key ? answers[key] : [];
      if (a instanceof Error) throw a;
      return { rows: (a ?? []) as never[], rowCount: (a ?? []).length };
    },
  };
  return { q, calls };
}

describe("pgToolStore", () => {
  it("reads the run, the agent and the grant by id and tool key, and maps the columns", async () => {
    const { q, calls } = fakeDb({
      "from public.ai_agent_runs": [
        { agent_id: AGENT, shop_id: SHOP, scope_type: "shop", status: "running" },
      ],
      "from public.ai_agents": [
        {
          scope_type: "shop",
          shop_id: SHOP,
          kind: "merchant_assistant",
          status: "active",
          autonomy_level: 2,
        },
      ],
      "from public.ai_tool_grants": [{ enabled: true, limits: { max_notes: 3 } }],
      "from public.ai_tool_calls": [
        { seq: 4, outcome: "executed", tool_key: "shop.sales_summary", input_hash: "a".repeat(64) },
      ],
    });
    const s = pgToolStore(q, []);
    expect(await s.loadRun(RUN)).toEqual({
      agentId: AGENT,
      shopId: SHOP,
      scope: "shop",
      status: "running",
    });
    expect(await s.loadAgent(AGENT)).toEqual({
      scope: "shop",
      shopId: SHOP,
      kind: "merchant_assistant",
      status: "active",
      autonomyLevel: 2,
    });
    expect(await s.loadGrant(AGENT, "shop.add_note")).toEqual({
      enabled: true,
      limits: { max_notes: 3 },
    });
    expect(await s.findCall(AGENT, `${RUN}:4`)).toEqual({
      seq: 4,
      outcome: "executed",
      toolKey: "shop.sales_summary",
      inputHash: "a".repeat(64),
    });
    expect(calls.map((c) => c.values)).toEqual([
      [RUN],
      [AGENT],
      [AGENT, "shop.add_note"],
      [AGENT, `${RUN}:4`],
    ]);
  });
  it("gives null for a missing row and throws on an odd row", async () => {
    const empty = pgToolStore(fakeDb().q, []);
    expect(await empty.loadRun(RUN)).toBeNull();
    expect(await empty.loadAgent(AGENT)).toBeNull();
    expect(await empty.loadGrant(AGENT, "a.b")).toBeNull();
    expect(await empty.findCall(AGENT, "k")).toBeNull();
    const odd = pgToolStore(
      fakeDb({
        "from public.ai_agents": [
          { scope_type: "shop", shop_id: SHOP, kind: "robot", status: "active", autonomy_level: 9 },
        ],
      }).q,
      [],
    );
    await expect(odd.loadAgent(AGENT)).rejects.toThrow();
  });
  it("inserts one call row for the shop with a JSON copy, and counts it on the run", async () => {
    const { q, calls } = fakeDb();
    const s = pgToolStore(q, []);
    await s.insertCall({
      runId: RUN,
      seq: 1,
      agentId: AGENT,
      shopId: SHOP,
      toolKey: "shop.sales_summary",
      riskClass: "read",
      inputHash: "a".repeat(64),
      inputRedacted: { days: 7 },
      outcome: "executed",
      refusalReason: null,
      proposalId: null,
      idempotencyKey: `${RUN}:1`,
    });
    await s.bumpRunToolCalls(RUN);
    expect(calls[0]!.text).toMatch(/insert into public\.ai_tool_calls/);
    expect(calls[0]!.values).toEqual([
      RUN,
      1,
      AGENT,
      SHOP,
      "shop.sales_summary",
      "read",
      "a".repeat(64),
      '{"days":7}',
      "executed",
      null,
      null,
      `${RUN}:1`,
    ]);
    expect(calls[1]!.text).toBe(
      "update public.ai_agent_runs set tool_calls = tool_calls + 1 where id = $1",
    );
  });
  it("the kill switch question runs inside a savepoint and fails closed", async () => {
    const open = fakeDb({ "private.ai_is_blocked": [{ blocked: false }] });
    expect(
      await pgToolStore(open.q, []).isBlocked({
        shopId: SHOP,
        agentKind: "merchant_assistant",
        toolKey: "shop.sales_summary",
      }),
    ).toBe(false);
    expect(open.calls.map((c) => c.text)).toEqual([
      "savepoint ai_blocked_check",
      "select private.ai_is_blocked($1, $2, $3) as blocked",
      "release savepoint ai_blocked_check",
    ]);
    const broken = fakeDb({ "private.ai_is_blocked": new Error("db") });
    expect(
      await pgToolStore(broken.q, []).isBlocked({
        shopId: SHOP,
        agentKind: "merchant_assistant",
        toolKey: "shop.sales_summary",
      }),
    ).toBe(true);
    expect(broken.calls.map((c) => c.text).at(-1)).toBe("rollback to savepoint ai_blocked_check");
    const env = fakeDb();
    expect(
      await pgToolStore(env.q, ["all"]).isBlocked({
        shopId: SHOP,
        agentKind: "merchant_assistant",
        toolKey: "shop.sales_summary",
      }),
    ).toBe(true);
  });
  it("savepoints for the tool itself", async () => {
    const { q, calls } = fakeDb();
    const s = pgToolStore(q, []);
    await s.savepoint();
    await s.rollbackToSavepoint();
    await s.releaseSavepoint();
    expect(calls.map((c) => c.text)).toEqual([
      "savepoint tool_call",
      "rollback to savepoint tool_call",
      "release savepoint tool_call",
    ]);
  });
});

describe("createPgToolExecutor", () => {
  it("runs one call as ONE agent transaction of the run's shop (actor ai), never a user or job transaction", async () => {
    const { q, calls } = fakeDb({
      "from public.ai_tool_calls where agent_id": [],
      "from public.ai_agent_runs": [
        { agent_id: AGENT, shop_id: SHOP, scope_type: "shop", status: "running" },
      ],
      "from public.ai_agents": [
        {
          scope_type: "shop",
          shop_id: SHOP,
          kind: "merchant_assistant",
          status: "active",
          autonomy_level: 3,
        },
      ],
      "from public.ai_tool_grants": [{ enabled: true, limits: {} }],
      "private.ai_is_blocked": [{ blocked: false }],
    });
    const used: string[] = [];
    const tx: TxRunner = {
      inUserTx: () => {
        throw new Error("not used");
      },
      inShopTx: () => {
        throw new Error("not used");
      },
      inJobTx: () => {
        throw new Error("not used");
      },
      inAgentTx: async (shop, fn) => {
        used.push(`agent:${shop}`);
        return fn(q);
      },
    };
    const registry = new ToolRegistry();
    registry.register(fakeTool({ execute: async () => ({ total: 9 }) }));
    const out = await createPgToolExecutor({ tx, disabledScopes: [], registry }).call({
      shopId: SHOP,
      agentId: AGENT,
      runId: RUN,
      toolKey: "shop.sales_summary",
      input: {},
      callIndex: 1,
      principal: { kind: "human", permissions: ["orders.read"] },
    });
    expect(out).toEqual({ status: "executed", seq: 1, result: '{"total":9}' });
    expect(used).toEqual([`agent:${SHOP}`]);
    const texts = calls.map((c) => c.text);
    expect(texts.some((t) => /insert into public\.ai_tool_calls/.test(t))).toBe(true);
    expect(texts.some((t) => /insert into public\.audit_logs/.test(t))).toBe(true);
    expect(texts.findIndex((t) => /insert into public\.ai_tool_calls/.test(t))).toBeLessThan(
      texts.findIndex((t) => /insert into public\.audit_logs/.test(t)),
    );
  });
});
