import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createPromptEvalHandler, PROMPT_EVAL_EVENT } from "./eval-job.js";
import { defineEvalSet } from "./evaluation.js";
import { defineOutputSchema } from "./output.js";
import type { EvalResult, EvalPorts } from "./evaluation.js";
import type { PromptRow, PromptsRepo } from "./repo.js";
import type { AiGateway } from "../gateway/gateway.js";
import type { GatewayOutcome } from "../gateway/types.js";
import type { OutboxJobContext } from "../../../jobs/registry.js";
import { PermanentJobError } from "../../../jobs/errors.js";

const SHOP = "22222222-2222-4222-8222-222222222222";
const VER = "33333333-3333-4333-8333-333333333333";
const AGENT = "11111111-1111-4111-8111-111111111111";

const output = defineOutputSchema({
  key: "reply_v1",
  schemaName: "reply",
  jsonSchema: { type: "object" },
  validator: z.object({ intent: z.string() }),
});
const set = defineEvalSet({
  key: "es",
  output,
  thresholdMilli: 500,
  cases: [
    { id: "a", user: "price?", equals: { intent: "price" } },
    { id: "b", user: "hi", equals: { intent: "hello" } },
  ],
});
const task = { set: set as never, route: "r_eval", maxOutputTokens: 200 };

const version = (over: Partial<PromptRow> = {}): PromptRow => ({
  id: VER,
  task: "customer_reply",
  agent_kind: "customer_chat",
  version: 1,
  status: "evaluating",
  output_schema_key: "reply_v1",
  content_hash: "a".repeat(64),
  content: "CANDIDATE TEXT",
  created_at: new Date(),
  approved_at: null,
  activated_at: null,
  retired_at: null,
  retired_reason: null,
  previous_version_id: null,
  ...over,
});

function setup(
  opts: {
    version?: PromptRow | null;
    agent?: string | null;
    answers?: GatewayOutcome<unknown>[];
    tasks?: boolean;
  } = {},
) {
  const started: unknown[] = [];
  const finished: EvalResult[] = [];
  const requests: { system: string; route: string; agentId: string; correlationId: string }[] = [];
  const ports: EvalPorts = {
    start: async (p) => {
      started.push(p);
      return "run-1";
    },
    finish: async (p) => {
      finished.push(p.result);
    },
  };
  const repo = {
    get: async () => (opts.version === undefined ? version() : opts.version),
    agentOf: async () => (opts.agent === undefined ? AGENT : opts.agent),
  } as unknown as PromptsRepo;
  let i = 0;
  const gateway = {
    call: async (input: {
      system: string;
      route: string;
      ctx: { agentId: string; correlationId: string };
    }) => {
      requests.push({
        system: input.system,
        route: input.route,
        agentId: input.ctx.agentId,
        correlationId: input.ctx.correlationId,
      });
      const a =
        opts.answers?.[i++] ?? ({ ok: true, data: { intent: "price" } } as GatewayOutcome<unknown>);
      return a;
    },
    callPrompt: async () => {
      throw new Error("the evaluation must not use callPrompt");
    },
  } as unknown as AiGateway;
  const handler = createPromptEvalHandler({
    repo,
    ports,
    gateway,
    tasks: () => (opts.tasks === false ? undefined : task),
  });
  const ctx = (payload: Record<string, unknown> = { versionId: VER }): OutboxJobContext =>
    ({
      shopId: SHOP,
      inTx: async (fn: (q: never) => Promise<unknown>) => fn({} as never),
      event: {
        id: "e",
        eventType: PROMPT_EVAL_EVENT,
        aggregateType: null,
        aggregateId: null,
        threadKey: null,
        payload,
        attempts: 1,
      },
    }) as unknown as OutboxJobContext;
  return { handler, ctx, started, finished, requests };
}

describe("prompt evaluation job", () => {
  it("asks every case with the CANDIDATE text as system text, through the gateway call (not callPrompt), as the shop's agent", async () => {
    const t = setup();
    await t.handler(t.ctx());
    expect(t.requests).toHaveLength(2);
    expect(
      t.requests.every(
        (r) =>
          r.system === "CANDIDATE TEXT" &&
          r.route === "r_eval" &&
          r.agentId === AGENT &&
          r.correlationId === `prompt_eval:${VER}`,
      ),
    ).toBe(true);
    expect(t.finished).toHaveLength(1);
    expect(t.finished[0]).toMatchObject({
      outcome: "passed",
      casesTotal: 2,
      casesPassed: 1,
      scoreMilli: 500,
    });
  });

  it("an invalid answer fails one case; a refusal (kill switch, budget) ends the run as error", async () => {
    const bad = setup({
      answers: [
        { ok: false, status: "bad_output", reason: "validation" },
        { ok: true, data: { intent: "hello" } } as GatewayOutcome<unknown>,
      ],
    });
    await bad.handler(bad.ctx());
    expect(bad.finished[0]).toMatchObject({ outcome: "passed", casesPassed: 1, casesTotal: 2 });
    const stop = setup({ answers: [{ ok: false, status: "over_budget", reason: "budget" }] });
    await stop.handler(stop.ctx());
    expect(stop.finished[0]).toMatchObject({ outcome: "error", errorReason: "over_budget" });
  });

  it("does nothing for a version that is gone or no longer evaluating (safe to run twice)", async () => {
    for (const v of [null, version({ status: "draft" }), version({ status: "approved" })]) {
      const t = setup({ version: v });
      await t.handler(t.ctx());
      expect(t.started).toHaveLength(0);
      expect(t.requests).toHaveLength(0);
    }
  });

  it("a payload without a version id, or a task without an evaluation set, is a permanent failure", async () => {
    const a = setup();
    await expect(a.handler(a.ctx({}))).rejects.toBeInstanceOf(PermanentJobError);
    const b = setup({ tasks: false });
    await expect(b.handler(b.ctx())).rejects.toBeInstanceOf(PermanentJobError);
  });

  it("a version that names another answer format, or a shop without its agent row, ends as a finished error run with no model call", async () => {
    const mismatch = setup({ version: version({ output_schema_key: "other_v1" }) });
    await mismatch.handler(mismatch.ctx());
    expect(mismatch.requests).toHaveLength(0);
    expect(mismatch.finished[0]).toMatchObject({
      outcome: "error",
      errorReason: "schema_mismatch",
      casesTotal: 0,
    });
    const noAgent = setup({ agent: null });
    await noAgent.handler(noAgent.ctx());
    expect(noAgent.requests).toHaveLength(0);
    expect(noAgent.finished[0]).toMatchObject({ outcome: "error", errorReason: "no_agent" });
  });
});
