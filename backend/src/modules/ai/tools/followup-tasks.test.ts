import { describe, expect, it } from "vitest";
import type { Queryable } from "../../../db/pool.js";
import { ToolFailure } from "./executor.js";
import {
  FOLLOWUP_LIMITS,
  createFollowupTools,
  followupFailure,
  registerFollowupTools,
} from "./followup-tasks.js";
import type { FollowupTasksRepo } from "./followup-tasks.js";
import { ToolRegistry } from "./registry.js";

// Phase 141: the follow-up task tool with an in-memory stand-in for the database function of migration 57 (its rules are tested in supabase/tests/followup_tasks.sql, not run yet).
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONV = "dddddddd-dddd-4ddd-8ddd-dddddddddd01";
const q = { query: async () => ({ rows: [] as never[], rowCount: 0 }) } as Queryable;
const ctx = (limits: Record<string, unknown> = { max_followups_per_day: 5 }) => ({
  q,
  shopId: SHOP,
  agentId: "agent-1",
  runId: "run-1",
  callIndex: 1,
  effectKey: "run-1:1",
  limits,
});

function make(opts: { fail?: unknown } = {}) {
  const calls: Parameters<FollowupTasksRepo["create"]>[1][] = [];
  const repo: FollowupTasksRepo = {
    create: async (_q, i) => {
      calls.push(i);
      if (opts.fail) throw opts.fail;
      return { taskId: "t-1", created: true };
    },
  };
  return { tool: createFollowupTools({ repo })[0]!, calls };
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

describe("followup.create", () => {
  it("is a bounded write that needs conversations.read and the limit max_followups_per_day", () => {
    const { tool } = make();
    expect(tool).toMatchObject({
      key: "followup.create",
      riskClass: "bounded_write",
      requiredPermission: "conversations.read",
      scope: "shop",
      idempotency: "run_and_call_index",
    });
    expect([...tool.limits]).toEqual([...FOLLOWUP_LIMITS]);
    expect([...FOLLOWUP_LIMITS]).toEqual(["max_followups_per_day"]);
  });
  it("passes the conversation, the title, the due time, the cap of the grant and the agent and run of the call", async () => {
    const { tool, calls } = make();
    expect(
      await run(tool, {
        conversation_id: CONV,
        title: "  Call Ali about the refund  ",
        due_at: "2026-12-21T10:00:00+05:00",
      }),
    ).toEqual({ task_id: "t-1", created: true });
    expect(calls).toEqual([
      {
        conversationId: CONV,
        title: "Call Ali about the refund",
        dueAt: "2026-12-21T10:00:00+05:00",
        maxPerDay: 5,
        agentId: "agent-1",
        runId: "run-1",
      },
    ]);
  });
  it("a task without a due time passes null", async () => {
    const { tool, calls } = make();
    await run(tool, { conversation_id: CONV, title: "Check delivery" });
    expect(calls[0]?.dueAt).toBeNull();
  });
  it("refuses a missing or bad limit before anything is written", async () => {
    const { tool, calls } = make();
    for (const l of [
      {},
      { max_followups_per_day: 0 },
      { max_followups_per_day: 1.5 },
      { max_followups_per_day: "5" },
      { max_notes_per_day: 5 },
    ]) {
      expect(
        await reason(run(tool, { conversation_id: CONV, title: "x" }, l)),
        JSON.stringify(l),
      ).toBe("limit_not_set");
    }
    expect(calls).toHaveLength(0);
  });
  it("refuses a bad input: no title, a long title, a due time that is not a date, an extra field such as a status, an assignee or a message", async () => {
    const { tool, calls } = make();
    const base = { conversation_id: CONV, title: "x" };
    for (const bad of [
      { conversation_id: CONV },
      { ...base, title: "   " },
      { ...base, title: "x".repeat(201) },
      { ...base, conversation_id: "nope" },
      { ...base, due_at: "tomorrow" },
      { ...base, due_at: "2026-12-21" },
      { ...base, status: "done" },
      { ...base, assigned_to: "me" },
      { ...base, message: "hello" },
      { ...base, shop_id: SHOP },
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
      ["CD143", "too_many_open_on_conversation"],
      ["22023", "limit_or_due_invalid"],
      ["23514", "invalid_title"],
    ] as const) {
      const { tool } = make({ fail: Object.assign(new Error("db"), { code }) });
      expect(await reason(run(tool, { conversation_id: CONV, title: "x" })), code).toBe(why);
    }
    const boom = new Error("boom");
    expect(followupFailure(boom)).toBe(boom);
  });
  it("is registered once by the worker call", () => {
    const registry = new ToolRegistry();
    registerFollowupTools(registry, { create: async () => ({ taskId: "t", created: true }) });
    expect(registry.get("followup.create")?.riskClass).toBe("bounded_write");
  });
});
