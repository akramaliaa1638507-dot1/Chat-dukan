import { describe, expect, it } from "vitest";
import type { Queryable } from "../../../db/pool.js";
import { PermanentJobError } from "../../../jobs/errors.js";
import type { OutboxJobContext } from "../../../jobs/registry.js";
import type { ToolExecutor } from "../tools/executor.js";
import { AGENT_RUN_MAX_ATTEMPTS, createAgentRunHandler } from "./handler.js";
import type { AgentRunDeps } from "./handler.js";
import { resolveBounds } from "./bounds.js";
import type { RunRow, RunStore } from "./run-store.js";
import type { AgentMessage, ModelResult, RunCounters, RunResult } from "./types.js";

// Phase 33A-3b-1: the agent.run handler over fakes (store, model, executor, job context). The SQL of the real store is in run-store.test.ts.
const SHOP = "11111111-1111-4111-8111-111111111111";
const AGENT = "22222222-2222-4222-8222-222222222222";
const RUN = "33333333-3333-4333-8333-333333333333";
const ZERO: RunCounters = {
  steps: 0,
  toolCalls: 0,
  toolAttempts: 0,
  inputTokens: 0,
  outputTokens: 0,
  costMicros: 0,
};
const USAGE = { inputTokens: 10, outputTokens: 5, costMicros: 100 };
const row = (over: Partial<RunRow> = {}): RunRow => ({
  id: RUN,
  agentId: AGENT,
  shopId: SHOP,
  agentKind: "customer_chat",
  agentStatus: "active",
  principalUserId: null,
  status: "running",
  triggerType: "customer_message",
  triggerRef: null,
  threadKey: "conv:1",
  counters: ZERO,
  attempts: 0,
  ...over,
});
const final = (text = "hello"): ModelResult => ({
  ok: true,
  turn: { kind: "final", text, usage: USAGE },
});

interface Opts {
  run?: RunRow | null;
  model?: ModelResult[] | null;
  prepare?:
    null | (() => Promise<{ principal: { kind: "customer" }; history: AgentMessage[] } | null>);
  blocked?: boolean;
  attempt?: number;
  aborted?: boolean;
  payload?: Record<string, unknown>;
  failFinish?: boolean;
  failProgress?: boolean;
  calls?: { seq: number; toolKey: string; outcome: string }[];
  executorThrows?: boolean;
  model2?: (history: readonly AgentMessage[]) => ModelResult;
  verifyFinal?: (text: string, history: readonly AgentMessage[]) => string | null;
}

function setup(o: Opts = {}) {
  const log: string[] = [];
  const progress: RunCounters[] = [];
  const finished: RunResult[] = [];
  const onFinished: { q: Queryable; result: RunResult }[] = [];
  const histories: AgentMessage[][] = [];
  const seen: { shopId: string; runId: string }[] = [];
  const gotCtx: unknown[] = [];
  let txCount = 0;
  const script = [...(o.model ?? [final()])];
  const q = (n: number): Queryable => ({ query: async () => ({ rows: [], rowCount: n }) });
  const store: RunStore = {
    load: async () => (o.run === undefined ? row() : o.run),
    markAttempt: async () => {
      log.push("attempt");
    },
    progress: async (_q, _id, c) => {
      if (o.failProgress) throw new Error("db");
      progress.push({ ...c });
    },
    finish: async (_q, _id, r) => {
      if (o.failFinish) throw new Error("db");
      log.push("finish");
      finished.push(r);
    },
    calls: async () => o.calls ?? [],
    bounds: async () => resolveBounds({ maxCostMicros: 10_000 }),
  };
  const executor: ToolExecutor = {
    call: async () => {
      if (o.executorThrows) throw new Error("db");
      return { status: "refused", seq: null, reason: "tool_not_registered" };
    },
  };
  const deps: AgentRunDeps = {
    store,
    executor,
    clock: { now: () => 0 },
    model: async (c, r) => {
      seen.push({ shopId: c.shopId, runId: r.id });
      return o.model === null
        ? null
        : {
            next: async ({ history }) => {
              histories.push([...history]);
              return o.model2 ? o.model2(history) : (script.shift() ?? final());
            },
          };
    },
    prepare: async () =>
      o.prepare === undefined
        ? { principal: { kind: "customer" }, history: [{ role: "user", text: "hi" }] }
        : o.prepare === null
          ? null
          : o.prepare(),
    isBlocked: async () => o.blocked === true,
    onFinished: async (qq, _run, result, c) => {
      log.push("onFinished");
      onFinished.push({ q: qq, result });
      gotCtx.push(c);
    },
    ...(o.verifyFinal ? { verifyFinal: o.verifyFinal } : {}),
  };
  const controller = new AbortController();
  if (o.aborted) controller.abort();
  const ctx = {
    shopId: SHOP,
    inTx: async <T>(fn: (qq: Queryable) => Promise<T>) => fn(q(++txCount)),
    outbox: { enqueue: async () => ({ id: "x", created: true }) },
    signal: controller.signal,
    logger: { info() {}, warn() {}, error() {} },
    event: {
      id: "e1",
      eventType: "agent.run",
      aggregateType: "agent_run",
      aggregateId: RUN,
      threadKey: "agent:conv:1",
      payload: o.payload ?? { agentId: AGENT, runId: RUN, trigger: "customer_message" },
      attempts: o.attempt ?? 1,
    },
  } as unknown as OutboxJobContext;
  return {
    run: () => createAgentRunHandler(deps)(ctx),
    log,
    progress,
    finished,
    onFinished,
    histories,
    seen,
    gotCtx,
    ctx,
  };
}

describe("agent.run handler: what it refuses to run", () => {
  it("an event without valid ids is a permanent error", async () => {
    for (const payload of [{}, { agentId: "x", runId: RUN }, { agentId: AGENT, runId: 5 }])
      await expect(setup({ payload }).run()).rejects.toBeInstanceOf(PermanentJobError);
  });
  it("an unknown run, another shop's run or another agent's run is a permanent error", async () => {
    for (const run of [
      null,
      row({ shopId: "99999999-9999-4999-8999-999999999999" }),
      row({ agentId: "99999999-9999-4999-8999-999999999999" }),
    ]) {
      const t = setup({ run });
      await expect(t.run()).rejects.toBeInstanceOf(PermanentJobError);
      expect(t.log).toEqual([]);
    }
  });
  it("a finished run is left alone (a repeated job)", async () => {
    const t = setup({ run: row({ status: "succeeded" }) });
    await t.run();
    expect(t.log).toEqual([]);
    expect(t.histories).toHaveLength(0);
  });
});

describe("agent.run handler: closing without running", () => {
  it("a paused or disabled agent closes the run as stopped and blocked, at no cost", async () => {
    for (const agentStatus of ["paused", "disabled"] as const) {
      const t = setup({ run: row({ agentStatus }) });
      await t.run();
      expect(t.finished[0]).toMatchObject({
        status: "stopped",
        endReason: "blocked",
        needsHuman: true,
        costMicros: 0,
      });
      expect(t.histories).toHaveLength(0);
    }
  });
  it("no model closes the run as stopped (model_stopped), before any message is built", async () => {
    let prepared = 0;
    const t = setup({
      model: null,
      prepare: async () => {
        prepared += 1;
        return null;
      },
    });
    await t.run();
    expect(t.finished[0]).toMatchObject({ status: "stopped", endReason: "model_stopped" });
    expect(prepared).toBe(0);
  });
  it("the model factory may be async and gets the job context and the run (33A-3b-2)", async () => {
    const t = setup({});
    await t.run();
    expect(t.seen).toEqual([{ shopId: SHOP, runId: RUN }]);
  });
  it("onFinished gets the job context (33A-3c-1)", async () => {
    const t = setup({});
    await t.run();
    expect(t.gotCtx[0]).toBe(t.ctx);
  });
  it("a final answer our check refuses closes the run as stopped (unsafe_final) with no text, and the check saw the conversation", async () => {
    let sawHistory: readonly AgentMessage[] = [];
    const t = setup({
      model: [final("The total is 999")],
      verifyFinal: (text, h) => {
        sawHistory = h;
        return text.includes("999") ? "number" : null;
      },
    });
    await t.run();
    expect(t.finished[0]).toMatchObject({
      status: "stopped",
      endReason: "unsafe_final",
      final: null,
      needsHuman: true,
    });
    expect(t.onFinished[0]!.result.final).toBeNull();
    expect(sawHistory.map((m) => m.role)).toEqual(["user"]);
  });
  it("a final answer our check accepts stays succeeded", async () => {
    const t = setup({ model: [final("Hello there")], verifyFinal: () => null });
    await t.run();
    expect(t.finished[0]).toMatchObject({
      status: "succeeded",
      endReason: "completed",
      final: "Hello there",
    });
  });
  it("nothing to run closes the run as blocked", async () => {
    const t = setup({ prepare: null });
    await t.run();
    expect(t.finished[0]).toMatchObject({ status: "stopped", endReason: "blocked" });
  });
  it("each of them also runs onFinished, in the same transaction as the closing update", async () => {
    const t = setup({ prepare: null });
    await t.run();
    expect(t.log).toEqual(["attempt", "finish", "onFinished"]);
  });
});

describe("agent.run handler: a run", () => {
  it("counts the attempt, runs the loop, writes the counters and closes the run with onFinished in the same transaction", async () => {
    const t = setup();
    await t.run();
    expect(t.log).toEqual(["attempt", "finish", "onFinished"]);
    expect(t.progress).toHaveLength(1);
    expect(t.finished[0]).toMatchObject({
      status: "succeeded",
      endReason: "completed",
      final: "hello",
      steps: 1,
      costMicros: 100,
      needsHuman: false,
    });
    expect(t.onFinished[0]!.result).toBe(t.finished[0]);
  });
  it("a kill switch stops the run before the first model call and needs a person", async () => {
    const t = setup({ blocked: true });
    await t.run();
    expect(t.finished[0]).toMatchObject({
      status: "stopped",
      endReason: "blocked",
      steps: 0,
      needsHuman: true,
    });
    expect(t.histories).toHaveLength(0);
  });
  it("a resumed run continues from its counters and is told which calls were already made", async () => {
    const t = setup({
      run: row({
        counters: {
          steps: 2,
          toolCalls: 1,
          toolAttempts: 1,
          inputTokens: 100,
          outputTokens: 40,
          costMicros: 700,
        },
        attempts: 1,
      }),
      calls: [{ seq: 1, toolKey: "shop.add_note", outcome: "executed" }],
    });
    await t.run();
    expect(t.finished[0]).toMatchObject({
      status: "succeeded",
      steps: 3,
      toolCalls: 1,
      inputTokens: 110,
      costMicros: 800,
    });
    const told = t.histories[0]!.filter((m) => m.role === "tool");
    expect(told).toHaveLength(1);
    expect(told[0]!.text).toContain("call 1 (shop.add_note)");
    expect(told[0]!.text).toContain("Do not repeat an action that already happened");
  });
  it("a run that was already over its cost bound is closed without a model call", async () => {
    const t = setup({ run: row({ counters: { ...ZERO, steps: 1, costMicros: 20_000 } }) });
    await t.run();
    expect(t.finished[0]).toMatchObject({ status: "stopped", endReason: "max_cost" });
    expect(t.histories).toHaveLength(0);
  });
  it("an executor that throws, or counters that cannot be kept, close the run as failed and needing a person", async () => {
    const tools: ModelResult = {
      ok: true,
      turn: { kind: "tools", text: "", calls: [{ toolKey: "a.b", input: {} }], usage: USAGE },
    };
    const a = setup({ model: [tools], executorThrows: true });
    await a.run();
    expect(a.finished[0]).toMatchObject({
      status: "failed",
      endReason: "tool_executor_error",
      needsHuman: true,
    });
    const b = setup({ failProgress: true });
    await b.run();
    expect(b.finished[0]).toMatchObject({
      status: "failed",
      endReason: "record_failed",
      needsHuman: true,
    });
  });
});

describe("agent.run handler: crashes and retries", () => {
  it("a failure on an early try is thrown again so the row is retried, and the run stays open", async () => {
    const t = setup({
      prepare: async () => {
        throw new Error("db down");
      },
      attempt: 1,
    });
    await expect(t.run()).rejects.toThrow("db down");
    expect(t.finished).toEqual([]);
  });
  it("a failure on the LAST try closes the run as failed (attempts_exhausted) so its thread is free again", async () => {
    const t = setup({
      prepare: async () => {
        throw new Error("db down");
      },
      attempt: AGENT_RUN_MAX_ATTEMPTS,
    });
    await t.run();
    expect(t.finished[0]).toMatchObject({
      status: "failed",
      endReason: "attempts_exhausted",
      needsHuman: true,
    });
    expect(t.log).toContain("onFinished");
  });
  it("a permanent error from the work closes the run at once", async () => {
    const t = setup({
      prepare: async () => {
        throw new PermanentJobError("bad");
      },
      attempt: 1,
    });
    await t.run();
    expect(t.finished[0]).toMatchObject({ status: "failed", endReason: "attempts_exhausted" });
  });
  it("a worker shutdown after the loop throws instead of closing the run", async () => {
    const t = setup({ aborted: true, attempt: 1 });
    await expect(t.run()).rejects.toThrow("aborted");
    expect(t.finished).toEqual([]);
  });
  it("a closing update that fails is thrown, not hidden", async () => {
    await expect(setup({ failFinish: true, attempt: 1 }).run()).rejects.toThrow("db");
  });
  it("the retry limit matches the registration", () => {
    expect(AGENT_RUN_MAX_ATTEMPTS).toBe(3);
  });
});
