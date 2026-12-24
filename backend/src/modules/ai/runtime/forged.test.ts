import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { AgentState, Principal } from "../tools/access.js";
import { ToolExecutorError, createToolExecutor } from "../tools/executor.js";
import type { CallRecord, RunFacts, ToolStore } from "../tools/executor.js";
import { ToolRegistry } from "../tools/registry.js";
import type { ToolContext } from "../tools/registry.js";
import { fakeTool } from "../tools/test-tool.js";
import { resolveBounds } from "./bounds.js";
import { runAgentLoop } from "./loop.js";
import type { ToolCallRequest, ToolExecutor } from "../tools/executor.js";
import type { ModelResult } from "./types.js";

// Phase 33A-3c-2: forged scope and forged agent id. What the model writes, or what a caller claims, never decides who a call is for.
// Real executor over a fake store; the real loop over a scripted model.
const SHOP = "11111111-1111-4111-8111-111111111111";
const OTHER_SHOP = "99999999-9999-4999-8999-999999999999";
const AGENT = "22222222-2222-4222-8222-222222222222";
const OTHER_AGENT = "88888888-8888-4888-8888-888888888888";
const RUN = "33333333-3333-4333-8333-333333333333";
const OTHER_RUN = "77777777-7777-4777-8777-777777777777";
const owner: Principal = { kind: "human", permissions: ["orders.read"] };

interface Opts {
  agent?: Partial<AgentState>;
  run?: Partial<RunFacts> | null;
}

function setup(o: Opts = {}) {
  const registry = new ToolRegistry();
  const seen: ToolContext[] = [];
  const effect = fakeTool({
    execute: async (ctx: ToolContext) => {
      seen.push(ctx);
      return { total: 5 };
    },
  });
  registry.register(effect);
  const inserted: CallRecord[] = [];
  const asked: string[] = [];
  const store: ToolStore = {
    q: { query: async () => ({ rows: [], rowCount: 0 }) },
    loadRun: async (id) => {
      asked.push(id);
      return o.run === null
        ? null
        : { agentId: AGENT, shopId: SHOP, scope: "shop", status: "running", ...o.run };
    },
    loadAgent: async () => ({
      scope: "shop",
      shopId: SHOP,
      kind: "merchant_assistant",
      status: "active",
      autonomyLevel: 3,
      ...o.agent,
    }),
    loadGrant: async () => ({ enabled: true, limits: {} }),
    findCall: async () => null,
    isBlocked: async () => false,
    insertCall: async (r) => {
      inserted.push(r);
    },
    bumpRunToolCalls: async () => {},
    savepoint: async () => {},
    rollbackToSavepoint: async () => {},
    releaseSavepoint: async () => {},
  };
  const exec = createToolExecutor({ registry, inTx: async (_shop, fn) => fn(store) });
  const call = (input: unknown, over: Partial<ToolCallRequest> = {}) =>
    exec.call({
      shopId: SHOP,
      agentId: AGENT,
      runId: RUN,
      toolKey: "shop.sales_summary",
      input,
      callIndex: 1,
      principal: owner,
      ...over,
    });
  return { call, inserted, seen, asked };
}

describe("forged identity in the tool input", () => {
  it("a shop id, agent id, run id, scope or principal inside the input is refused as invalid input and nothing runs", async () => {
    const forged: Record<string, unknown>[] = [
      { shopId: OTHER_SHOP },
      { shop_id: OTHER_SHOP },
      { agentId: OTHER_AGENT },
      { agent_id: OTHER_AGENT },
      { runId: OTHER_RUN },
      { scope: "platform" },
      { principal: { kind: "human", permissions: ["orders.approve"] } },
      { days: 7, shopId: OTHER_SHOP },
    ];
    for (const input of forged) {
      const t = setup();
      const out = await t.call(input);
      expect([JSON.stringify(input), out]).toEqual([
        JSON.stringify(input),
        { status: "refused", seq: 1, reason: "invalid_input" },
      ]);
      expect(t.seen).toHaveLength(0);
      expect(t.inserted).toHaveLength(1);
      expect(t.inserted[0]).toMatchObject({
        shopId: SHOP,
        agentId: AGENT,
        runId: RUN,
        outcome: "refused",
        refusalReason: "invalid_input",
      });
    }
  });
  it("even a tool whose schema has a field called shopId gets the shop of the RUN in its context, and the model's value stays only an input", async () => {
    const registry = new ToolRegistry();
    const seen: { ctx: ToolContext; input: unknown }[] = [];
    registry.register(
      fakeTool({
        inputSchema: z.object({ shopId: z.string() }).strict(),
        execute: async (ctx: ToolContext, input: unknown) => {
          seen.push({ ctx, input });
          return { total: 1 };
        },
      }),
    );
    const store: ToolStore = {
      q: { query: async () => ({ rows: [], rowCount: 0 }) },
      loadRun: async () => ({ agentId: AGENT, shopId: SHOP, scope: "shop", status: "running" }),
      loadAgent: async () => ({
        scope: "shop",
        shopId: SHOP,
        kind: "merchant_assistant",
        status: "active",
        autonomyLevel: 3,
      }),
      loadGrant: async () => ({ enabled: true, limits: {} }),
      findCall: async () => null,
      isBlocked: async () => false,
      insertCall: async () => {},
      bumpRunToolCalls: async () => {},
      savepoint: async () => {},
      rollbackToSavepoint: async () => {},
      releaseSavepoint: async () => {},
    };
    const exec = createToolExecutor({ registry, inTx: async (_s, fn) => fn(store) });
    await exec.call({
      shopId: SHOP,
      agentId: AGENT,
      runId: RUN,
      toolKey: "shop.sales_summary",
      input: { shopId: OTHER_SHOP },
      callIndex: 1,
      principal: owner,
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.ctx).toMatchObject({ shopId: SHOP, agentId: AGENT, runId: RUN });
    expect(seen[0]!.ctx.shopId).not.toBe(OTHER_SHOP);
  });
});

describe("forged identity in the request", () => {
  it("a run that is another agent's, another shop's, a platform run or already finished throws and records nothing", async () => {
    const runs: (Partial<RunFacts> | null)[] = [
      null,
      { agentId: OTHER_AGENT },
      { shopId: OTHER_SHOP },
      { scope: "platform" },
      { shopId: null },
      { status: "succeeded" },
      { status: "stopped" },
    ];
    for (const run of runs) {
      const t = setup({ run });
      await expect(t.call({})).rejects.toBeInstanceOf(ToolExecutorError);
      expect(t.inserted).toHaveLength(0);
      expect(t.seen).toHaveLength(0);
    }
  });
  it("an agent row of another shop, a platform agent or a platform tool on a shop agent is refused as a scope mismatch", async () => {
    for (const agent of [
      { shopId: OTHER_SHOP },
      { scope: "platform" as const, shopId: null },
      { shopId: null },
    ]) {
      const t = setup({ agent });
      expect(await t.call({})).toMatchObject({ status: "refused", reason: "scope_mismatch" });
      expect(t.seen).toHaveLength(0);
    }
  });
  it("a customer principal on a merchant agent, and a person on the customer chat agent, are refused", async () => {
    const a = setup();
    expect(await a.call({}, { principal: { kind: "customer" } })).toMatchObject({
      status: "refused",
      reason: "principal_not_allowed",
    });
    const b = setup({ agent: { kind: "customer_chat" } });
    expect(await b.call({})).toMatchObject({ status: "refused", reason: "principal_not_allowed" });
    expect(a.seen.length + b.seen.length).toBe(0);
  });
  it("a person's missing permission is not made up by the model: the permission list comes from the request, not from the input", async () => {
    const t = setup();
    expect(await t.call({ permissions: ["orders.read"] })).toMatchObject({
      status: "refused",
      reason: "invalid_input",
    });
    expect(await t.call({}, { principal: { kind: "human", permissions: [] } })).toMatchObject({
      status: "refused",
      reason: "human_lacks_permission",
    });
  });
  it("the executor asks the store only for the run id of the request and records the identity of the request", async () => {
    const t = setup();
    await t.call({ days: 1 });
    expect(t.asked).toEqual([RUN]);
    expect(t.inserted[0]).toMatchObject({
      shopId: SHOP,
      agentId: AGENT,
      runId: RUN,
      idempotencyKey: `${RUN}:1`,
    });
  });
});

describe("forged identity through the loop", () => {
  const usage = { inputTokens: 1, outputTokens: 1, costMicros: 1 };
  it("every tool call carries the shop, agent, run and principal of the RUN, whatever the model wrote in the call", async () => {
    const requests: ToolCallRequest[] = [];
    const executor: ToolExecutor = {
      call: async (r) => {
        requests.push(r);
        return { status: "refused", seq: r.callIndex, reason: "invalid_input" };
      },
    };
    const script: ModelResult[] = [
      {
        ok: true,
        turn: {
          kind: "tools",
          text: "",
          calls: [
            {
              toolKey: "shop.sales_summary",
              input: {
                shopId: OTHER_SHOP,
                agentId: OTHER_AGENT,
                runId: OTHER_RUN,
                principal: { kind: "human", permissions: ["*"] },
              },
            },
          ],
          usage,
        },
      },
      { ok: true, turn: { kind: "final", text: "ok", usage } },
    ];
    const r = await runAgentLoop({
      shopId: SHOP,
      agentId: AGENT,
      runId: RUN,
      principal: { kind: "customer" },
      history: [
        { role: "system", text: "rules" },
        { role: "user", text: "hi" },
      ],
      bounds: resolveBounds({ maxCostMicros: 10_000 }),
      model: { next: async () => script.shift() as ModelResult },
      executor,
      clock: { now: () => 0 },
    });
    expect(r.status).toBe("succeeded");
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      shopId: SHOP,
      agentId: AGENT,
      runId: RUN,
      principal: { kind: "customer" },
      callIndex: 1,
    });
    // The forged values stay inside `input`, where the strict schema of the tool refuses them.
    expect(JSON.stringify({ ...requests[0], input: null })).not.toContain(OTHER_SHOP);
  });
});
