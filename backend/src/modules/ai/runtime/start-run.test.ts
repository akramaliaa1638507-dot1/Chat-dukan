import { describe, expect, it } from "vitest";
import type { Queryable } from "../../../db/pool.js";
import { startAgentRun } from "./start-run.js";
import type { StartRunInput } from "./start-run.js";

// Phase 33A-3c-1: the one place that creates a run, over a fake database and a fake outbox.
const SHOP = "11111111-1111-4111-8111-111111111111";
const AGENT = "22222222-2222-4222-8222-222222222222";
const RUN = "33333333-3333-4333-8333-333333333333";
const CONV = "44444444-4444-4444-8444-444444444444";
const input: StartRunInput = {
  shopId: SHOP,
  agentId: AGENT,
  agentKind: "customer_chat",
  triggerType: "customer_message",
  triggerRef: "msg-1",
  threadKey: `conversation:${CONV}`,
  principalUserId: null,
};

function setup(answers: { rows: { id: string }[] }[]) {
  const sql: { text: string; params: unknown[] }[] = [];
  const events: Record<string, unknown>[] = [];
  const q: Queryable = {
    query: async (text: string, params?: unknown[]) => {
      sql.push({ text, params: params ?? [] });
      return (answers.shift() ?? { rows: [] }) as never;
    },
  } as Queryable;
  const outbox = {
    enqueue: async (_q: Queryable, e: Record<string, unknown>) => {
      events.push(e);
      return { id: "e", created: true };
    },
  };
  return { q, outbox: outbox as never, sql, events };
}

describe("startAgentRun", () => {
  it("writes the run row and the agent.run event together", async () => {
    const t = setup([{ rows: [{ id: RUN }] }]);
    expect(await startAgentRun(t.outbox, t.q, input)).toEqual({ status: "created", runId: RUN });
    expect(t.sql).toHaveLength(1);
    expect(t.sql[0]!.text).toMatch(/insert into public\.ai_agent_runs/);
    expect(t.sql[0]!.text).toMatch(/on conflict do nothing/);
    expect(t.sql[0]!.params).toEqual([
      AGENT,
      SHOP,
      "customer_chat",
      "customer_message",
      "msg-1",
      `conversation:${CONV}`,
      null,
    ]);
    expect(t.events).toHaveLength(1);
    expect(t.events[0]).toMatchObject({
      shopId: SHOP,
      eventType: "agent.run",
      idempotencyKey: `agent_run:${RUN}`,
      threadKey: `agent:conversation:${CONV}`,
      payload: { agentId: AGENT, runId: RUN, trigger: "customer_message" },
    });
  });
  it("the same trigger twice is the existing run, and no second event is written", async () => {
    const t = setup([{ rows: [] }, { rows: [{ id: RUN }] }]);
    expect(await startAgentRun(t.outbox, t.q, input)).toEqual({ status: "existing", runId: RUN });
    expect(t.events).toHaveLength(0);
  });
  it("a thread that already has a running run is busy, and nothing is written", async () => {
    const t = setup([{ rows: [] }, { rows: [] }]);
    expect(await startAgentRun(t.outbox, t.q, input)).toEqual({ status: "busy" });
    expect(t.events).toHaveLength(0);
  });
  it("refuses a bad input before any SQL", async () => {
    const t = setup([]);
    for (const bad of [
      { ...input, shopId: "x" },
      { ...input, agentKind: "company_assistant" },
      { ...input, triggerRef: "" },
      { ...input, threadKey: "" },
      { ...input, extra: 1 },
    ]) {
      await expect(startAgentRun(t.outbox, t.q, bad as never)).rejects.toThrow();
    }
    expect(t.sql).toHaveLength(0);
  });
});
