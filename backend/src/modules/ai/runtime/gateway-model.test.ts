import { describe, expect, it } from "vitest";
import type { AiGateway, GatewayOutcome, PromptCallInput } from "../gateway/index.js";
import type { ToolExecutor } from "../tools/executor.js";
import { AGENT_STEP_KEY, AGENT_STEP_MAX_OUTPUT_TOKENS } from "./agent-step.js";
import { createGatewayModel, gatewayCtxFor } from "./gateway-model.js";
import { resolveBounds } from "./bounds.js";
import { MAX_MESSAGE_CHARS } from "./render.js";
import type { ToolOffer } from "./tool-offer.js";
import { runAgentLoop } from "./loop.js";
import type { AgentMessage } from "./types.js";

// Phase 33A-3b-2: the model port over a fake AI gateway. No provider, no database.
const SHOP = "11111111-1111-4111-8111-111111111111";
const AGENT = "22222222-2222-4222-8222-222222222222";
const RUN = "33333333-3333-4333-8333-333333333333";
const CONV = "44444444-4444-4444-8444-444444444444";
const ctx = {
  scope: "shop" as const,
  agentKind: "merchant_assistant" as const,
  agentId: AGENT,
  shopId: SHOP,
  correlationId: RUN,
  conversationId: null,
};
const offer: ToolOffer = {
  key: "shop.sales_summary",
  description: "Total sales.",
  inputSchema: { type: "object" },
};
const history: AgentMessage[] = [
  { role: "system", text: "rules" },
  { role: "user", text: "How much did we sell?" },
];
const live = () => new AbortController().signal;

type Answer = { kind: string; text: string; tool: string; input_json: string };
const answer = (a: Partial<Answer> = {}): Answer => ({
  kind: "final",
  text: "Done.",
  tool: "",
  input_json: "",
  ...a,
});
const okOutcome = (
  data: Answer,
  usage = { input_tokens: 100, output_tokens: 20 },
  costMicro = 500,
): GatewayOutcome<unknown> =>
  ({
    ok: true,
    data,
    usage,
    costMicro,
    provider: "openai",
    model: "m",
    routeUsed: "primary",
  }) as GatewayOutcome<unknown>;
const refused = (status: string, reason = "x"): GatewayOutcome<unknown> =>
  ({ ok: false, status, reason }) as GatewayOutcome<unknown>;

function fake(
  script: (GatewayOutcome<unknown> | Error | (() => Promise<GatewayOutcome<unknown>>))[],
) {
  const calls: PromptCallInput<unknown>[] = [];
  const gateway = {
    callPrompt: async (input: PromptCallInput<unknown>) => {
      calls.push(input);
      const s = script.shift();
      if (s === undefined) throw new Error("the script ran out");
      if (s instanceof Error) throw s;
      return typeof s === "function" ? s() : s;
    },
  } as unknown as Pick<AiGateway, "callPrompt">;
  return { gateway, calls };
}

describe("the call to the gateway", () => {
  it("is one callPrompt of the task agent_step with the route, the format and the rendered text, and no system text", async () => {
    const f = fake([okOutcome(answer())]);
    await createGatewayModel({ gateway: f.gateway, ctx, offers: [offer] }).next({
      history,
      signal: live(),
    });
    expect(f.calls).toHaveLength(1);
    const c = f.calls[0] as PromptCallInput<unknown> & Record<string, unknown>;
    expect(c).toMatchObject({
      route: "agent_step",
      task: "agent_step",
      kind: "structured",
      maxOutputTokens: AGENT_STEP_MAX_OUTPUT_TOKENS,
      ctx,
    });
    expect(c.output.key).toBe(AGENT_STEP_KEY);
    expect(Object.keys(c)).not.toContain("system");
    expect(c.user).toContain('"tool":"shop.sales_summary"');
    expect(c.user).toContain('{"n":2,"role":"user","text":"How much did we sell?"}');
  });
});

describe("the answer", () => {
  it("a final answer becomes a final turn with the usage and the cost of the gateway", async () => {
    const f = fake([okOutcome(answer({ text: "  42 orders.  " }))]);
    const r = await createGatewayModel({ gateway: f.gateway, ctx, offers: [] }).next({
      history,
      signal: live(),
    });
    expect(r).toEqual({
      ok: true,
      turn: {
        kind: "final",
        text: "42 orders.",
        usage: { inputTokens: 100, outputTokens: 20, costMicros: 500 },
      },
    });
  });
  it("a tool answer becomes ONE call with the input as an object, and a short record as the text", async () => {
    const f = fake([
      okOutcome(
        answer({
          kind: "tool",
          text: "looking",
          tool: "shop.sales_summary",
          input_json: '{"days":7}',
        }),
      ),
    ]);
    const r = await createGatewayModel({ gateway: f.gateway, ctx, offers: [offer] }).next({
      history,
      signal: live(),
    });
    expect(r.ok).toBe(true);
    if (!r.ok || r.turn.kind !== "tools") throw new Error("expected a tools turn");
    expect(r.turn.calls).toEqual([{ toolKey: "shop.sales_summary", input: { days: 7 } }]);
    expect(JSON.parse(r.turn.text)).toEqual({
      kind: "tool",
      text: "looking",
      tool: "shop.sales_summary",
      input_json: '{"days":7}',
    });
    expect(r.turn.usage).toEqual({ inputTokens: 100, outputTokens: 20, costMicros: 500 });
  });
  it("a long note is cut so the next step's text stays small", async () => {
    const big = JSON.stringify({ q: "x".repeat(1800) });
    const f = fake([
      okOutcome(
        answer({
          kind: "tool",
          text: "t".repeat(900),
          tool: "shop.sales_summary",
          input_json: big,
        }),
      ),
    ]);
    const r = await createGatewayModel({ gateway: f.gateway, ctx, offers: [offer] }).next({
      history,
      signal: live(),
    });
    if (!r.ok || r.turn.kind !== "tools") throw new Error("expected a tools turn");
    expect(r.turn.text.length).toBeLessThan(MAX_MESSAGE_CHARS);
    expect(r.turn.calls[0]?.input).toEqual({ q: "x".repeat(1800) });
  });
});

describe("a refusal or a failure of the gateway", () => {
  const stops = ["blocked", "over_budget", "scope_denied", "no_route", "no_prompt"];
  const fails = ["provider_failed", "bad_output"];
  for (const status of stops) {
    it(`${status} stops the run`, async () => {
      const r = await createGatewayModel({
        gateway: fake([refused(status, "why")]).gateway,
        ctx,
        offers: [],
      }).next({ history, signal: live() });
      expect(r).toEqual({ ok: false, status: "stopped", reason: `${status}:why` });
    });
  }
  for (const status of fails) {
    it(`${status} fails the run`, async () => {
      const r = await createGatewayModel({
        gateway: fake([refused(status, "why")]).gateway,
        ctx,
        offers: [],
      }).next({ history, signal: live() });
      expect(r).toEqual({ ok: false, status: "failed", reason: `${status}:why` });
    });
  }
  it("an exception from the gateway fails the step without leaking its message", async () => {
    const r = await createGatewayModel({
      gateway: fake([new Error("secret provider text")]).gateway,
      ctx,
      offers: [],
    }).next({ history, signal: live() });
    expect(r).toEqual({ ok: false, status: "failed", reason: "gateway_error" });
  });
});

describe("the wall time and the size", () => {
  it("a signal that already fired makes no call", async () => {
    const f = fake([okOutcome(answer())]);
    const c = new AbortController();
    c.abort();
    const r = await createGatewayModel({ gateway: f.gateway, ctx, offers: [] }).next({
      history,
      signal: c.signal,
    });
    expect(r).toEqual({ ok: false, status: "stopped", reason: "max_wall_time" });
    expect(f.calls).toHaveLength(0);
  });
  it("a call still running when the signal fires is given up", async () => {
    const c = new AbortController();
    const f = fake([
      () =>
        new Promise<GatewayOutcome<unknown>>((resolve) =>
          setTimeout(() => resolve(okOutcome(answer())), 200),
        ),
    ]);
    setTimeout(() => c.abort(), 20);
    const r = await createGatewayModel({ gateway: f.gateway, ctx, offers: [] }).next({
      history,
      signal: c.signal,
    });
    expect(r).toEqual({ ok: false, status: "stopped", reason: "max_wall_time" });
  });
  it("a history over the size limit makes no call and stops the run", async () => {
    const f = fake([okOutcome(answer())]);
    const big: AgentMessage[] = Array.from({ length: 12 }, () => ({
      role: "tool" as const,
      text: "y".repeat(MAX_MESSAGE_CHARS),
    }));
    const r = await createGatewayModel({ gateway: f.gateway, ctx, offers: [] }).next({
      history: big,
      signal: live(),
    });
    expect(r).toEqual({ ok: false, status: "stopped", reason: "history_too_large" });
    expect(f.calls).toHaveLength(0);
  });
});

describe("gatewayCtxFor", () => {
  const run = { id: RUN, agentId: AGENT, shopId: SHOP, agentKind: "customer_chat" as const };
  it("uses the run id as the correlation id and reads the conversation from the thread key", () => {
    expect(gatewayCtxFor({ ...run, threadKey: `conversation:${CONV}` })).toEqual({
      scope: "shop",
      agentKind: "customer_chat",
      agentId: AGENT,
      shopId: SHOP,
      correlationId: RUN,
      conversationId: CONV,
    });
  });
  it("anything else in the thread key is no conversation", () => {
    for (const k of [
      null,
      "",
      "assistant:abc",
      `conversation:${CONV}x`,
      "conversation:not-a-uuid",
      `x conversation:${CONV}`,
    ])
      expect(gatewayCtxFor({ ...run, threadKey: k }).conversationId).toBeNull();
  });
});

describe("with the bounded loop", () => {
  it("a tool call, then a final answer: the second step sees the assistant record and the tool result, and the counters carry the gateway cost", async () => {
    const f = fake([
      okOutcome(
        answer({ kind: "tool", text: "", tool: "shop.sales_summary", input_json: '{"days":7}' }),
      ),
      okOutcome(answer({ text: "42 orders." }), { input_tokens: 150, output_tokens: 10 }, 700),
    ]);
    const requests: unknown[] = [];
    const executor: ToolExecutor = {
      call: async (req) => {
        requests.push(req);
        return { status: "executed", seq: 1, result: '{"orders":42}' };
      },
    };
    const r = await runAgentLoop({
      shopId: SHOP,
      agentId: AGENT,
      runId: RUN,
      principal: { kind: "customer" },
      history,
      bounds: resolveBounds({ maxCostMicros: 100_000 }),
      model: createGatewayModel({ gateway: f.gateway, ctx, offers: [offer] }),
      executor,
      clock: { now: () => 0 },
    });
    expect(r).toMatchObject({
      status: "succeeded",
      endReason: "completed",
      final: "42 orders.",
      steps: 2,
      toolCalls: 1,
      inputTokens: 250,
      outputTokens: 30,
      costMicros: 1200,
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      toolKey: "shop.sales_summary",
      input: { days: 7 },
      callIndex: 1,
    });
    const second = f.calls[1]?.user ?? "";
    expect(second).toContain('"role":"assistant"');
    expect(second).toContain('"role":"tool"');
    expect(second).toContain("TOOL RESULT (data from the system;");
    expect(second).toContain('{\\"orders\\":42}');
  });
  it("a model that asks for something the executor refuses gets the refusal as data and can still answer", async () => {
    const f = fake([
      okOutcome(answer({ kind: "tool", tool: "shop.refund", input_json: "{}" })),
      okOutcome(answer({ text: "I cannot do that." })),
    ]);
    const executor: ToolExecutor = {
      call: async () => ({ status: "refused", seq: null, reason: "tool_not_registered" }),
    };
    const r = await runAgentLoop({
      shopId: SHOP,
      agentId: AGENT,
      runId: RUN,
      principal: { kind: "customer" },
      history,
      bounds: resolveBounds({ maxCostMicros: 100_000 }),
      model: createGatewayModel({ gateway: f.gateway, ctx, offers: [offer] }),
      executor,
      clock: { now: () => 0 },
    });
    expect(r).toMatchObject({
      status: "succeeded",
      final: "I cannot do that.",
      toolCalls: 0,
      toolAttempts: 1,
    });
  });
});
