import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createAiGateway } from "./gateway.js";
import { createAdapterRegistry } from "../provider/index.js";
import { createCircuitBreaker } from "../provider/circuit-breaker.js";
import type { AIProviderAdapter, ProviderKey, StructuredResult } from "../provider/index.js";
import type { GatewayPorts, RateAnswer, RunRecord } from "./types.js";

// Phase 33-2B-1: the call rate check (per shop and per conversation) right after the budget.
const AGENT = "11111111-1111-4111-8111-111111111111";
const SHOP = "22222222-2222-4222-8222-222222222222";
const CONV = "33333333-3333-4333-8333-333333333333";

function setup(rate: GatewayPorts["rate"], over: Partial<GatewayPorts> = {}) {
  const runs: RunRecord[] = [];
  const seen: string[] = [];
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
    isBlocked: async () => {
      seen.push("blocked");
      return false;
    },
    budget: async () => {
      seen.push("budget");
      return { allowed: true, currency: "USD" };
    },
    getRoute: async () => {
      seen.push("route");
      return {
        primary: { provider: "openai", model: "m1" },
        fallback: null,
        allowedKinds: ["customer_chat"],
        needsVision: false,
      };
    },
    getAudioRoute: async () => ({
      primary: { provider: "openai", model: "a1" },
      fallback: null,
      allowedKinds: ["customer_chat"],
    }),
    getPrice: async () => ({
      inputPerMillionMicro: 1,
      outputPerMillionMicro: 1,
      currency: "USD",
      audioPerMinuteMicro: 1,
    }),
    getActivePrompts: async () => null,
    recordRun: async (r) => {
      runs.push(r);
    },
    now: () => 0,
    ...(rate
      ? {
          rate: async (c) => {
            seen.push("rate");
            return rate(c);
          },
        }
      : {}),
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
    conversationId: CONV,
  };
  const input = {
    ctx,
    route: "r",
    kind: "structured" as const,
    system: "s",
    user: "u",
    schema: { type: "object" },
    schemaName: "x",
    maxOutputTokens: 10,
    validator: z.object({ a: z.number() }),
  };
  return { gw, runs, input, ctx, seen, calls: () => called };
}
const answer = (a: RateAnswer) => async () => a;

describe("AiGateway: call rate (33-2B-1)", () => {
  it("a shop over its rate is refused BEFORE route and provider, with a run row that has the conversation", async () => {
    const t = setup(answer({ allowed: false, reason: "shop_rate" }));
    expect(await t.gw.call(t.input)).toMatchObject({
      ok: false,
      status: "over_budget",
      reason: "shop_rate",
    });
    expect(t.calls()).toBe(0);
    expect(t.seen).toEqual(["blocked", "budget", "rate"]);
    expect(t.runs).toHaveLength(1);
    expect(t.runs[0]).toMatchObject({
      status: "over_budget",
      errorReason: "shop_rate",
      conversationId: CONV,
      costMicro: 0,
    });
  });
  it("a conversation over its rate is refused", async () => {
    const t = setup(answer({ allowed: false, reason: "conversation_rate" }));
    expect(await t.gw.call(t.input)).toMatchObject({
      ok: false,
      status: "over_budget",
      reason: "conversation_rate",
    });
    expect(t.calls()).toBe(0);
  });
  it("a not allowed answer with no reason still refuses", async () => {
    const t = setup(answer({ allowed: false, reason: null }));
    expect(await t.gw.call(t.input)).toMatchObject({ ok: false, reason: "rate_limit" });
  });
  it("a rate read that fails refuses the call (fail closed)", async () => {
    const t = setup(async () => {
      throw new Error("db");
    });
    expect(await t.gw.call(t.input)).toMatchObject({
      ok: false,
      status: "over_budget",
      reason: "rate_unavailable",
    });
    expect(t.calls()).toBe(0);
  });
  it("an allowed call goes through and its run row carries the conversation id", async () => {
    const t = setup(answer({ allowed: true, reason: null }));
    expect(await t.gw.call(t.input)).toMatchObject({ ok: true });
    expect(t.runs[0]).toMatchObject({ status: "ok", conversationId: CONV });
  });
  it("a call without a conversation writes null", async () => {
    const t = setup(answer({ allowed: true, reason: null }));
    await t.gw.call({ ...t.input, ctx: { ...t.ctx, conversationId: undefined } });
    expect(t.runs[0]?.conversationId).toBeNull();
  });
  it("a fake without the port is not checked", async () => {
    const t = setup(undefined);
    expect(await t.gw.call(t.input)).toMatchObject({ ok: true });
  });
  it("the budget refusal comes first, the rate check never runs for a shop with no budget", async () => {
    const t = setup(answer({ allowed: true, reason: null }), {
      budget: async () => ({ allowed: false, currency: "USD" }),
    });
    expect(await t.gw.call(t.input)).toMatchObject({ reason: "budget" });
    expect(t.seen).not.toContain("rate");
  });
  it("a voice transcription is checked too", async () => {
    const t = setup(answer({ allowed: false, reason: "shop_rate" }));
    expect(
      await t.gw.transcribe({
        ctx: t.ctx,
        route: "r",
        audio: { mime: "audio/ogg", filename: "a.ogg", bytes: new Uint8Array(1500) },
      }),
    ).toMatchObject({ ok: false, status: "over_budget", reason: "shop_rate" });
    expect(t.calls()).toBe(0);
  });
});

describe("AiGateway: automatic pause (33-2B-2)", () => {
  function withPause(a: RateAnswer, pause: GatewayPorts["pause"]) {
    const t = setup(answer(a), pause ? { pause } : {});
    return t;
  }
  it("a refusal that asks for a pause turns the switch on once, then refuses as before", async () => {
    const paused: string[] = [];
    const t = withPause({ allowed: false, reason: "shop_rate", pause: true }, async (c) => {
      paused.push(`${c.shopId}:${c.agentKind}`);
    });
    expect(await t.gw.call(t.input)).toMatchObject({
      ok: false,
      status: "over_budget",
      reason: "shop_rate",
    });
    expect(paused).toEqual([`${SHOP}:customer_chat`]);
    expect(t.calls()).toBe(0);
    expect(t.runs).toHaveLength(1);
  });
  it("a refusal that does not ask for a pause does not touch the switch", async () => {
    const paused: string[] = [];
    const t = withPause({ allowed: false, reason: "conversation_rate", pause: false }, async () => {
      paused.push("x");
    });
    await t.gw.call(t.input);
    expect(paused).toEqual([]);
  });
  it("an allowed call never pauses", async () => {
    const paused: string[] = [];
    const t = withPause({ allowed: true, reason: null, pause: true }, async () => {
      paused.push("x");
    });
    expect(await t.gw.call(t.input)).toMatchObject({ ok: true });
    expect(paused).toEqual([]);
  });
  it("a pause that fails does not change the answer: the call is refused with the same reason", async () => {
    const t = withPause({ allowed: false, reason: "shop_rate", pause: true }, async () => {
      throw new Error("db");
    });
    expect(await t.gw.call(t.input)).toMatchObject({
      ok: false,
      status: "over_budget",
      reason: "shop_rate",
    });
  });
  it("a fake without the pause port still refuses", async () => {
    const t = withPause({ allowed: false, reason: "shop_rate", pause: true }, undefined);
    expect(await t.gw.call(t.input)).toMatchObject({ ok: false, reason: "shop_rate" });
  });
  it("a voice transcription can pause too", async () => {
    const paused: string[] = [];
    const t = withPause({ allowed: false, reason: "shop_rate", pause: true }, async () => {
      paused.push("v");
    });
    await t.gw.transcribe({
      ctx: t.ctx,
      route: "r",
      audio: { mime: "audio/ogg", filename: "a.ogg", bytes: new Uint8Array(1500) },
    });
    expect(paused).toEqual(["v"]);
  });
});
