import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createAiGateway } from "./gateway.js";
import { createAdapterRegistry } from "../provider/index.js";
import { createCircuitBreaker } from "../provider/circuit-breaker.js";
import type { AIProviderAdapter, ProviderKey, StructuredResult } from "../provider/index.js";
import type { GatewayPorts, RunRecord } from "./types.js";

// Phase 93: the gateway platform path. A platform call (the Company AI) goes through the same checks as a shop call, in the same order,
// with the platform ports: kill switch, platform budget in USD, platform run record. No shop, no call rate, no audio.
const AGENT = "33333333-3333-4333-8333-333333333333";
const PRICE = {
  inputPerMillionMicro: 1_000_000,
  outputPerMillionMicro: 2_000_000,
  currency: "USD",
};

function setup(over: Partial<GatewayPorts> = {}) {
  const runs: RunRecord[] = [];
  let providerCalls = 0;
  let rateCalls = 0;
  const adapter: AIProviderAdapter = {
    key: "openai" as ProviderKey,
    capabilities: {
      structuredOutput: true,
      nativeStructuredOutput: true,
      vision: true,
      audio: true,
    },
    extractStructured: async (): Promise<StructuredResult> => {
      providerCalls += 1;
      return {
        data: { a: 1 },
        usage: { input_tokens: 1000, output_tokens: 500 },
        model: "m",
        provider: "openai",
      };
    },
    describeImage: async (): Promise<StructuredResult> => {
      providerCalls += 1;
      return {
        data: { a: 1 },
        usage: { input_tokens: 1000, output_tokens: 500 },
        model: "m",
        provider: "openai",
      };
    },
    transcribe: async () => {
      providerCalls += 1;
      return { text: "", model: "m", provider: "openai" };
    },
  };
  const ports: GatewayPorts = {
    isBlocked: async () => false,
    budget: async () => ({ allowed: true, currency: "USD" }),
    rate: async () => {
      rateCalls += 1;
      return { allowed: false, reason: "shop_rate" };
    },
    getRoute: async () => ({
      primary: { provider: "openai", model: "m1" },
      fallback: null,
      allowedKinds: ["company_assistant"],
      needsVision: false,
    }),
    getPrice: async () => PRICE,
    getActivePrompts: async () => null,
    recordRun: async (r) => {
      runs.push(r);
    },
    now: () => 0,
    ...over,
  };
  const gw = createAiGateway(ports, {
    adapters: createAdapterRegistry([adapter]),
    breaker: createCircuitBreaker(),
    sleep: async () => {},
    random: () => 0,
  });
  const ctx = {
    scope: "platform" as const,
    agentKind: "company_assistant" as const,
    agentId: AGENT,
    shopId: null,
    correlationId: "report-1",
  };
  const input = {
    ctx,
    route: "report_narrative",
    kind: "structured" as const,
    system: "s",
    user: "u",
    schema: { type: "object" },
    schemaName: "x",
    maxOutputTokens: 100,
    validator: z.object({ a: z.number() }),
  };
  return { gw, runs, input, ctx, providerCalls: () => providerCalls, rateCalls: () => rateCalls };
}

describe("AiGateway: the platform path", () => {
  it("a platform call is no longer refused: it is made once and ONE platform run row is written (no shop, USD, cost from the price)", async () => {
    const { gw, runs, input, providerCalls } = setup();
    const out = await gw.call(input);
    expect(out).toMatchObject({ ok: true, costMicro: 2000 });
    expect(providerCalls()).toBe(1);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      scope: "platform",
      agentKind: "company_assistant",
      agentId: AGENT,
      shopId: null,
      status: "ok",
      currency: "USD",
      costMicro: 2000,
      route: "report_narrative",
    });
  });

  it("the call rate (per shop, per conversation) is never asked for a platform call", async () => {
    const p = setup();
    expect(await p.gw.call(p.input)).toMatchObject({ ok: true });
    expect(p.rateCalls()).toBe(0);
  });

  it("a forged kind is refused as a bad shape without any lookup or row: platform with a shop agent kind, shop with the company kind", async () => {
    const { gw, runs, input, providerCalls } = setup();
    expect(
      await gw.call({ ...input, ctx: { ...input.ctx, agentKind: "customer_chat" } }),
    ).toMatchObject({ ok: false, status: "scope_denied", reason: "scope_shape" });
    expect(
      await gw.call({ ...input, ctx: { ...input.ctx, agentKind: "merchant_assistant" } }),
    ).toMatchObject({ ok: false, reason: "scope_shape" });
    expect(
      await gw.call({
        ...input,
        ctx: {
          scope: "shop",
          agentKind: "company_assistant",
          agentId: AGENT,
          shopId: "22222222-2222-4222-8222-222222222222",
          correlationId: "c",
        },
      }),
    ).toMatchObject({ ok: false, reason: "scope_shape" });
    expect(
      await gw.call({
        ...input,
        ctx: { ...input.ctx, shopId: "22222222-2222-4222-8222-222222222222" },
      }),
    ).toMatchObject({ ok: false, reason: "scope_shape" });
    expect(runs).toHaveLength(0);
    expect(providerCalls()).toBe(0);
  });

  it("the kill switch fails closed on the platform path, with a platform row and no provider call", async () => {
    for (const isBlocked of [
      async () => true,
      async () => {
        throw new Error("db");
      },
    ]) {
      const { gw, runs, input, providerCalls } = setup({ isBlocked });
      expect(await gw.call(input)).toMatchObject({
        ok: false,
        status: "blocked",
        reason: "kill_switch",
      });
      expect(runs.map((r) => [r.scope, r.status])).toEqual([["platform", "blocked"]]);
      expect(providerCalls()).toBe(0);
    }
  });

  it("no platform budget, a failing budget read or a budget in another currency means no call", async () => {
    const none = setup({ budget: async () => ({ allowed: false, currency: null }) });
    expect(await none.gw.call(none.input)).toMatchObject({
      ok: false,
      status: "over_budget",
      reason: "budget",
    });
    const broken = setup({
      budget: async () => {
        throw new Error("db");
      },
    });
    expect(await broken.gw.call(broken.input)).toMatchObject({
      ok: false,
      status: "over_budget",
      reason: "budget",
    });
    const eur = setup({ budget: async () => ({ allowed: true, currency: "EUR" }) });
    expect(await eur.gw.call(eur.input)).toMatchObject({
      ok: false,
      status: "over_budget",
      reason: "platform_currency",
    });
    for (const t of [none, broken, eur]) {
      expect(t.providerCalls()).toBe(0);
      expect(t.runs).toHaveLength(1);
    }
  });

  it("a model whose price is not in USD is refused before any money is spent", async () => {
    const { gw, runs, input, providerCalls } = setup({
      getPrice: async () => ({ ...PRICE, currency: "PKR" }),
    });
    expect(await gw.call(input)).toMatchObject({
      ok: false,
      status: "no_route",
      reason: "currency_mismatch",
    });
    expect(providerCalls()).toBe(0);
    expect(runs[0]).toMatchObject({ scope: "platform", status: "no_route" });
  });

  it("the route must list the company assistant", async () => {
    const { gw, input, providerCalls } = setup({
      getRoute: async () => ({
        primary: { provider: "openai", model: "m1" },
        fallback: null,
        allowedKinds: ["customer_chat"],
        needsVision: false,
      }),
    });
    expect(await gw.call(input)).toMatchObject({
      ok: false,
      status: "scope_denied",
      reason: "kind_not_allowed",
    });
    expect(providerCalls()).toBe(0);
  });

  it("the estimate check works on the platform limits: a worst case above the per call limit or what is left is not started", async () => {
    const run = setup({ limits: async () => ({ maxRunMicros: 1, remainingMicros: null }) });
    expect(await run.gw.call(run.input)).toMatchObject({
      ok: false,
      status: "over_budget",
      reason: "run_limit",
    });
    const left = setup({ limits: async () => ({ maxRunMicros: null, remainingMicros: 1 }) });
    expect(await left.gw.call(left.input)).toMatchObject({
      ok: false,
      status: "over_budget",
      reason: "budget_estimate",
    });
    const broken = setup({
      limits: async () => {
        throw new Error("agent refused");
      },
    });
    expect(await broken.gw.call(broken.input)).toMatchObject({
      ok: false,
      status: "over_budget",
      reason: "limits_unavailable",
    });
    for (const t of [run, left, broken]) expect(t.providerCalls()).toBe(0);
  });

  it("a prompt call with no active shared prompt is refused as no_prompt and recorded as a platform row", async () => {
    const { gw, runs, input, providerCalls } = setup({
      getActivePrompts: async () => ({ shared: null, shop: null }),
    });
    const out = await gw.callPrompt({
      ctx: input.ctx,
      route: "report_narrative",
      kind: "structured",
      task: "report_narrative",
      output: {
        key: "k",
        schemaName: "x",
        jsonSchema: { type: "object" },
        validator: z.object({ a: z.number() }),
      },
      user: "u",
      maxOutputTokens: 100,
    });
    expect(out).toMatchObject({ ok: false, status: "no_prompt", reason: "no_shared_prompt" });
    expect(providerCalls()).toBe(0);
    expect(runs.map((r) => [r.scope, r.status])).toEqual([["platform", "no_prompt"]]);
  });

  it("a failing prompt lookup is refused as no_prompt too (fail closed)", async () => {
    const { gw, runs, input, providerCalls } = setup({
      getActivePrompts: async () => {
        throw new Error("db");
      },
    });
    const out = await gw.callPrompt({
      ctx: input.ctx,
      route: "report_narrative",
      kind: "structured",
      task: "report_narrative",
      output: {
        key: "k",
        schemaName: "x",
        jsonSchema: { type: "object" },
        validator: z.object({ a: z.number() }),
      },
      user: "u",
      maxOutputTokens: 100,
    });
    expect(out).toMatchObject({ ok: false, status: "no_prompt", reason: "prompt_lookup" });
    expect(providerCalls()).toBe(0);
    expect(runs.map((r) => r.status)).toEqual(["no_prompt"]);
  });

  it("the platform asks for its prompts with no shop", async () => {
    const queries: unknown[] = [];
    const { gw, input } = setup({
      getActivePrompts: async (q) => {
        queries.push(q);
        return null;
      },
    });
    await gw.callPrompt({
      ctx: input.ctx,
      route: "report_narrative",
      kind: "structured",
      task: "report_narrative",
      output: {
        key: "k",
        schemaName: "x",
        jsonSchema: { type: "object" },
        validator: z.object({ a: z.number() }),
      },
      user: "u",
      maxOutputTokens: 100,
    });
    expect(queries).toEqual([
      { shopId: null, task: "report_narrative", agentKind: "company_assistant" },
    ]);
  });

  it("speech to text stays a shop call: a platform audio call is refused with no row", async () => {
    const { gw, runs, input, providerCalls } = setup();
    expect(
      await gw.transcribe({
        ctx: input.ctx,
        route: "voice",
        audio: { mime: "audio/ogg", filename: "a.ogg", bytes: new Uint8Array(10) },
      }),
    ).toMatchObject({ ok: false, status: "scope_denied", reason: "platform_no_audio" });
    expect(
      await gw.transcribe({
        ctx: { ...input.ctx, agentKind: "customer_chat" },
        route: "voice",
        audio: { mime: "audio/ogg", filename: "a.ogg", bytes: new Uint8Array(10) },
      }),
    ).toMatchObject({ ok: false, reason: "scope_shape" });
    expect(runs).toHaveLength(0);
    expect(providerCalls()).toBe(0);
  });
});
