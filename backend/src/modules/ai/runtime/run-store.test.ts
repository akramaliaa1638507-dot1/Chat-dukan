import { describe, expect, it } from "vitest";
import type { Queryable } from "../../../db/pool.js";
import { pgRunStore } from "./run-store.js";

// Phase 33A-3b-1: the SQL of the run store (fake database).
const SHOP = "11111111-1111-4111-8111-111111111111";
const AGENT = "22222222-2222-4222-8222-222222222222";
const RUN = "33333333-3333-4333-8333-333333333333";

function fakeQ(answer: unknown[] | Error = []) {
  const calls: { text: string; values: unknown[] | undefined }[] = [];
  const q: Queryable = {
    query: async (text: string, values?: unknown[]) => {
      calls.push({ text, values });
      if (answer instanceof Error) throw answer;
      return { rows: answer as never[], rowCount: answer.length };
    },
  };
  return { q, calls };
}

describe("pgRunStore", () => {
  it("loads a run with its agent and turns bigint strings into numbers", async () => {
    const { q, calls } = fakeQ([
      {
        id: RUN,
        agent_id: AGENT,
        shop_id: SHOP,
        agent_kind: "customer_chat",
        agent_status: "active",
        status: "running",
        trigger_type: "customer_message",
        trigger_ref: "msg-1",
        thread_key: "conv:1",
        principal_user_id: null,
        steps: "2",
        tool_calls: 1,
        input_tokens: "100",
        output_tokens: "40",
        cost_micros: "700",
        attempts: 1,
      },
    ]);
    const r = await pgRunStore.load(q, RUN);
    expect(r).toEqual({
      id: RUN,
      agentId: AGENT,
      shopId: SHOP,
      agentKind: "customer_chat",
      agentStatus: "active",
      status: "running",
      triggerType: "customer_message",
      triggerRef: "msg-1",
      threadKey: "conv:1",
      principalUserId: null,
      attempts: 1,
      counters: {
        steps: 2,
        toolCalls: 1,
        toolAttempts: 1,
        inputTokens: 100,
        outputTokens: 40,
        costMicros: 700,
      },
    });
    expect(calls[0]!.values).toEqual([RUN]);
    expect(calls[0]!.text).toMatch(/join public\.ai_agents/);
  });
  it("gives null for no row and throws on an odd row", async () => {
    expect(await pgRunStore.load(fakeQ([]).q, RUN)).toBeNull();
    await expect(
      pgRunStore.load(
        fakeQ([
          {
            id: RUN,
            agent_id: AGENT,
            shop_id: SHOP,
            agent_kind: "robot",
            agent_status: "active",
            status: "running",
            trigger_type: "x",
            thread_key: null,
            steps: 0,
            tool_calls: 0,
            input_tokens: 0,
            output_tokens: 0,
            cost_micros: 0,
            attempts: 0,
          },
        ]).q,
        RUN,
      ),
    ).rejects.toThrow();
  });
  it("every write touches only a running run, and counters can only grow", async () => {
    const { q, calls } = fakeQ();
    await pgRunStore.markAttempt(q, RUN);
    await pgRunStore.progress(q, RUN, {
      steps: 1,
      toolCalls: 2,
      toolAttempts: 3,
      inputTokens: 4,
      outputTokens: 5,
      costMicros: 6,
    });
    await pgRunStore.finish(q, RUN, {
      steps: 1,
      toolCalls: 2,
      toolAttempts: 3,
      inputTokens: 4,
      outputTokens: 5,
      costMicros: 6,
      status: "stopped",
      endReason: "max_steps",
      final: null,
      needsHuman: true,
    });
    expect(calls).toHaveLength(3);
    for (const c of calls) expect(c.text).toMatch(/where id = \$1 and status = 'running'/);
    expect(calls[0]!.text).toContain("attempts = attempts + 1");
    expect(calls[1]!.values).toEqual([RUN, 1, 2, 4, 5, 6]);
    expect(calls[1]!.text.match(/greatest\(/g)).toHaveLength(5);
    expect(calls[2]!.values).toEqual([RUN, "stopped", "max_steps", 1, 2, 4, 5, 6]);
    expect(calls[2]!.text).toContain("ended_at = now()");
    expect(calls[2]!.text.match(/greatest\(/g)).toHaveLength(5);
    for (const c of calls) expect(c.text).not.toMatch(/\bdelete\b|\binsert\b/i);
  });
  it("reads the recorded calls of a run in order", async () => {
    const { q, calls } = fakeQ([
      { seq: "1", tool_key: "shop.add_note", outcome: "executed" },
      { seq: 2, tool_key: "shop.x_y", outcome: "refused" },
    ]);
    expect(await pgRunStore.calls(q, RUN)).toEqual([
      { seq: 1, toolKey: "shop.add_note", outcome: "executed" },
      { seq: 2, toolKey: "shop.x_y", outcome: "refused" },
    ]);
    expect(calls[0]!.text).toMatch(/order by seq/);
  });
  it("bounds come from the smallest run limit and step limit of the shop's budget rows", async () => {
    const { q, calls } = fakeQ([{ max_run: "250000", max_steps: 4 }]);
    expect(await pgRunStore.bounds(q, SHOP, "customer_chat")).toMatchObject({
      maxCostMicros: 250_000,
      maxSteps: 4,
      maxToolCalls: 10,
    });
    expect(calls[0]!.values).toEqual([SHOP, "customer_chat"]);
  });
  it("no budget row gives a cost bound of 0 (the run stops before its first step)", async () => {
    expect(
      await pgRunStore.bounds(fakeQ([{ max_run: null, max_steps: null }]).q, SHOP, "customer_chat"),
    ).toMatchObject({ maxCostMicros: 0, maxSteps: 6 });
    expect(await pgRunStore.bounds(fakeQ([]).q, SHOP, "customer_chat")).toMatchObject({
      maxCostMicros: 0,
    });
  });
});
