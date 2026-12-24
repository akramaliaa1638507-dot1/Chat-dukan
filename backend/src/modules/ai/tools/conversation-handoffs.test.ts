import { describe, expect, it } from "vitest";
import type { Queryable } from "../../../db/pool.js";
import { ToolFailure } from "./executor.js";
import {
  REQUEST_HUMAN_LIMITS,
  createConversationHandoffTools,
  handoffFailure,
  registerConversationHandoffTools,
} from "./conversation-handoffs.js";
import type { ConversationHandoffsRepo } from "./conversation-handoffs.js";
import { ToolRegistry } from "./registry.js";

// Phase 137: the ask-for-a-person tool with an in-memory stand-in for the database function of migration 55 (its rules are tested in supabase/tests/ai_request_human.sql, not run yet).
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONV = "dddddddd-dddd-4ddd-8ddd-dddddddddd01";
const q = { query: async () => ({ rows: [] as never[], rowCount: 0 }) } as Queryable;
const ctx = (limits: Record<string, unknown> = { max_handoffs_per_day: 5 }) => ({
  q,
  shopId: SHOP,
  agentId: "agent-1",
  runId: "run-1",
  callIndex: 1,
  effectKey: "run-1:1",
  limits,
});

function make(opts: { fail?: unknown } = {}) {
  const calls: Parameters<ConversationHandoffsRepo["request"]>[1][] = [];
  const repo: ConversationHandoffsRepo = {
    request: async (_q, i) => {
      calls.push(i);
      if (opts.fail) throw opts.fail;
      return { handoffId: "h-1", created: true };
    },
  };
  return { tool: createConversationHandoffTools({ repo })[0]!, calls };
}
const run = (
  t: ReturnType<typeof make>["tool"],
  input: unknown,
  limits?: Record<string, unknown>,
) => (t.execute as NonNullable<typeof t.execute>)(ctx(limits), input);
const reason = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof ToolFailure ? e.message : "other";
  }
};

describe("conversation.request_human", () => {
  it("is a bounded write that needs messages.send and the limit max_handoffs_per_day", () => {
    const { tool } = make();
    expect(tool).toMatchObject({
      key: "conversation.request_human",
      riskClass: "bounded_write",
      requiredPermission: "messages.send",
      scope: "shop",
      idempotency: "run_and_call_index",
    });
    expect([...tool.limits]).toEqual([...REQUEST_HUMAN_LIMITS]);
    expect([...REQUEST_HUMAN_LIMITS]).toEqual(["max_handoffs_per_day"]);
  });
  it("passes the conversation, the reason, the cap of the grant and the agent and run of the call; nothing else comes from the model", async () => {
    const { tool, calls } = make();
    expect(
      await run(tool, { conversation_id: CONV, reason: "  Customer wants a manager.  " }),
    ).toEqual({ handoff_id: "h-1", created: true });
    expect(calls).toEqual([
      {
        conversationId: CONV,
        reason: "Customer wants a manager.",
        maxPerDay: 5,
        agentId: "agent-1",
        runId: "run-1",
      },
    ]);
  });
  it("refuses a missing or bad limit before anything is written", async () => {
    const { tool, calls } = make();
    for (const l of [
      {},
      { max_handoffs_per_day: 0 },
      { max_handoffs_per_day: 1.5 },
      { max_handoffs_per_day: "5" },
      { max_notes_per_day: 5 },
    ])
      expect(
        await reason(run(tool, { conversation_id: CONV, reason: "x" }, l)),
        JSON.stringify(l),
      ).toBe("limit_not_set");
    expect(calls).toHaveLength(0);
  });
  it("refuses a bad input: no reason, a long reason, an extra field such as a status, an ai mode or a message to send", async () => {
    const { tool, calls } = make();
    for (const bad of [
      { conversation_id: CONV },
      { conversation_id: CONV, reason: "   " },
      { conversation_id: CONV, reason: "x".repeat(1001) },
      { conversation_id: "nope", reason: "x" },
      { conversation_id: CONV, reason: "x", status: "closed" },
      { conversation_id: CONV, reason: "x", ai_mode: "on" },
      { conversation_id: CONV, reason: "x", message: "hello" },
    ]) {
      expect(await reason(run(tool, bad)), JSON.stringify(bad)).toBe("other");
    }
    expect(calls).toHaveLength(0);
  });
  it("turns the refusals of the database into short readable reasons", async () => {
    for (const [code, why] of [
      ["P0002", "conversation_not_found"],
      ["CD137", "agent_or_run_not_of_shop"],
      ["CD138", "daily_limit"],
      ["CD139", "conversation_closed"],
      ["22023", "limit_not_set"],
      ["23514", "invalid_reason"],
    ] as const) {
      const { tool } = make({ fail: Object.assign(new Error("db"), { code }) });
      expect(await reason(run(tool, { conversation_id: CONV, reason: "x" })), code).toBe(why);
    }
    const boom = new Error("boom");
    expect(handoffFailure(boom)).toBe(boom);
  });
  it("is registered once by the worker call", () => {
    const registry = new ToolRegistry();
    registerConversationHandoffTools(registry, {
      request: async () => ({ handoffId: "h", created: true }),
    });
    expect(registry.get("conversation.request_human")?.riskClass).toBe("bounded_write");
  });
});
