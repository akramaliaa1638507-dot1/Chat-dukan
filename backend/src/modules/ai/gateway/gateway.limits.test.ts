import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createAiGateway } from "./gateway.js";
import { estimateCallCostMicro, estimateInputTokens, IMAGE_INPUT_TOKEN_ALLOWANCE } from "./cost.js";
import { createAdapterRegistry } from "../provider/index.js";
import { createCircuitBreaker } from "../provider/circuit-breaker.js";
import type { AIProviderAdapter, ProviderKey, StructuredResult } from "../provider/index.js";
import type { GatewayPorts, RunLimits, RunRecord } from "./types.js";

// Phase 33-2A: the estimate check before a call (per call limit and what is left of the budget).
const AGENT = "11111111-1111-4111-8111-111111111111";
const SHOP = "22222222-2222-4222-8222-222222222222";
const PRICE = {
  inputPerMillionMicro: 1_000_000,
  outputPerMillionMicro: 2_000_000,
  currency: "USD",
};

function setup(limits: GatewayPorts["limits"], over: Partial<GatewayPorts> = {}) {
  const runs: RunRecord[] = [];
  let called = 0;
  const adapter: AIProviderAdapter = {
    key: "openai" as ProviderKey,
    capabilities: {
      structuredOutput: true,
      nativeStructuredOutput: true,
      vision: true,
      audio: true,
    },
    extractStructured: async (): Promise<StructuredResult> => {
      called += 1;
      return {
        data: { a: 1 },
        usage: { input_tokens: 10, output_tokens: 5 },
        model: "m",
        provider: "openai",
      };
    },
    describeImage: async (): Promise<StructuredResult> => {
      called += 1;
      return {
        data: { a: 1 },
        usage: { input_tokens: 10, output_tokens: 5 },
        model: "m",
        provider: "openai",
      };
    },
    transcribe: async () => {
      called += 1;
      return { text: "hello", model: "m", provider: "openai" };
    },
  };
  const ports: GatewayPorts = {
    isBlocked: async () => false,
    budget: async () => ({ allowed: true, currency: "USD" }),
    getRoute: async () => ({
      primary: { provider: "openai", model: "m1" },
      fallback: null,
      allowedKinds: ["customer_chat"],
      needsVision: false,
    }),
    getAudioRoute: async () => ({
      primary: { provider: "openai", model: "a1" },
      fallback: null,
      allowedKinds: ["customer_chat"],
    }),
    getPrice: async () => ({ ...PRICE, audioPerMinuteMicro: 6_000_000 }),
    getActivePrompts: async () => null,
    recordRun: async (r) => {
      runs.push(r);
    },
    now: () => 0,
    ...(limits ? { limits } : {}),
    ...over,
  };
  const gw = createAiGateway(ports, {
    adapters: createAdapterRegistry([adapter]),
    breaker: createCircuitBreaker(),
    sleep: async () => {},
    random: () => 0,
  });
  const ctx = {
    scope: "shop" as const,
    agentKind: "customer_chat" as const,
    agentId: AGENT,
    shopId: SHOP,
    correlationId: "c1",
  };
  const input = {
    ctx,
    route: "r",
    kind: "structured" as const,
    system: "s".repeat(100),
    user: "u".repeat(100),
    schema: { type: "object" },
    schemaName: "x",
    maxOutputTokens: 100,
    validator: z.object({ a: z.number() }),
  };
  return { gw, runs, input, ctx, calls: () => called };
}
// Worst case of `input`: 200 input tokens at 1 micro each and 100 output tokens at 2 micro each = 400 micro.
const lim = (l: RunLimits) => async () => l;

describe("estimate helpers", () => {
  it("count one token per character, Urdu and emoji included, and a fixed allowance for a picture", () => {
    expect(estimateInputTokens(["abc", "اردو"], false)).toBe(7);
    expect(estimateInputTokens(["a😀"], false)).toBe(2);
    expect(estimateInputTokens([], true)).toBe(IMAGE_INPUT_TOKEN_ALLOWANCE);
  });
  it("the worst case is integer money rounded up from input and the full output limit", () => {
    expect(estimateCallCostMicro(200, 100, PRICE)).toBe(400);
    expect(estimateCallCostMicro(1, 0, { ...PRICE, inputPerMillionMicro: 1 })).toBe(1);
  });
});

describe("AiGateway: estimate check (33-2A)", () => {
  it("a call whose worst case is above the per call limit is refused BEFORE the provider, with a run row", async () => {
    const { gw, runs, input, calls } = setup(lim({ maxRunMicros: 399, remainingMicros: 100_000 }));
    expect(await gw.call(input)).toMatchObject({
      ok: false,
      status: "over_budget",
      reason: "run_limit",
    });
    expect(calls()).toBe(0);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      status: "over_budget",
      errorReason: "run_limit",
      costMicro: 0,
    });
  });
  it("a call whose worst case is above what is left of the budget is refused", async () => {
    const { gw, input, calls } = setup(lim({ maxRunMicros: 10_000, remainingMicros: 399 }));
    expect(await gw.call(input)).toMatchObject({
      ok: false,
      status: "over_budget",
      reason: "budget_estimate",
    });
    expect(calls()).toBe(0);
  });
  it("a call exactly at both limits goes through", async () => {
    const { gw, input, calls } = setup(lim({ maxRunMicros: 400, remainingMicros: 400 }));
    expect(await gw.call(input)).toMatchObject({ ok: true });
    expect(calls()).toBe(1);
  });
  it("null limits do not block", async () => {
    const { gw, input } = setup(lim({ maxRunMicros: null, remainingMicros: null }));
    expect(await gw.call(input)).toMatchObject({ ok: true });
  });
  it("a limits read that fails refuses the call (fail closed)", async () => {
    const { gw, input, calls } = setup(async () => {
      throw new Error("db");
    });
    expect(await gw.call(input)).toMatchObject({
      ok: false,
      status: "over_budget",
      reason: "limits_unavailable",
    });
    expect(calls()).toBe(0);
  });
  it("a fake without the port is not checked (older callers keep working)", async () => {
    const { gw, input } = setup(undefined);
    expect(await gw.call(input)).toMatchObject({ ok: true });
  });
  it("a picture adds its allowance to the estimate", async () => {
    const { gw, input, calls } = setup(lim({ maxRunMicros: 400, remainingMicros: null }), {
      getRoute: async () => ({
        primary: { provider: "openai", model: "m1" },
        fallback: null,
        allowedKinds: ["customer_chat"],
        needsVision: true,
      }),
    });
    expect(
      await gw.call({ ...input, kind: "image", image: { mime: "image/png", base64: "AA==" } }),
    ).toMatchObject({ ok: false, reason: "run_limit" });
    expect(calls()).toBe(0);
  });
  it("the check uses the dearer of primary and fallback", async () => {
    const prices = async (p: ProviderKey) =>
      p === "openai" ? PRICE : { ...PRICE, inputPerMillionMicro: 10_000_000 };
    const { gw, input } = setup(lim({ maxRunMicros: 1000, remainingMicros: null }), {
      getRoute: async () => ({
        primary: { provider: "openai", model: "m1" },
        fallback: { provider: "anthropic", model: "m2" },
        allowedKinds: ["customer_chat"],
        needsVision: false,
      }),
      getPrice: prices,
    });
    expect(await gw.call(input)).toMatchObject({ ok: false, reason: "run_limit" });
  });
  it("a voice transcription is checked on its estimated length", async () => {
    const audio = { mime: "audio/ogg", filename: "a.ogg", bytes: new Uint8Array(60 * 1500) }; // 60 seconds at 6 000 000 per minute = 6 000 000
    const refused = setup(lim({ maxRunMicros: 5_999_999, remainingMicros: null }));
    expect(await refused.gw.transcribe({ ctx: refused.ctx, route: "r", audio })).toMatchObject({
      ok: false,
      status: "over_budget",
      reason: "run_limit",
    });
    expect(refused.calls()).toBe(0);
    const allowed = setup(lim({ maxRunMicros: 6_000_000, remainingMicros: null }));
    expect(await allowed.gw.transcribe({ ctx: allowed.ctx, route: "r", audio })).toMatchObject({
      ok: true,
    });
  });
});
