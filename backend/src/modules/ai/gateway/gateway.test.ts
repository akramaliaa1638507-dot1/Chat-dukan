import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createAiGateway } from "./gateway.js";
import { computeCostMicro } from "./cost.js";
import { AiProviderError, createAdapterRegistry } from "../provider/index.js";
import { createCircuitBreaker } from "../provider/circuit-breaker.js";
import type { AIProviderAdapter, ProviderKey, StructuredResult } from "../provider/index.js";
import type { GatewayPorts, RouteRow, RunRecord } from "./types.js";

const AGENT = "11111111-1111-4111-8111-111111111111";
const SHOP = "22222222-2222-4222-8222-222222222222";

const adapter = (key: ProviderKey, run: () => Promise<StructuredResult>): AIProviderAdapter => ({
  key,
  capabilities: { structuredOutput: true, nativeStructuredOutput: true, vision: true, audio: true },
  extractStructured: run,
  describeImage: run,
  transcribe: async () => ({ text: "", model: "m", provider: key }),
});
const answer =
  (key: ProviderKey, data: unknown, usage = { input_tokens: 1000, output_tokens: 500 }) =>
  async (): Promise<StructuredResult> => ({ data, usage, model: "m", provider: key });

const route = (over: Partial<RouteRow> = {}): RouteRow => ({
  primary: { provider: "openai", model: "m1" },
  fallback: null,
  allowedKinds: ["customer_chat"],
  needsVision: false,
  ...over,
});

function setup(
  over: Partial<GatewayPorts> = {},
  adapters: AIProviderAdapter[] = [adapter("openai", answer("openai", { a: 1 }))],
) {
  const runs: RunRecord[] = [];
  const calls = { route: 0, price: 0 };
  const ports: GatewayPorts = {
    isBlocked: async () => false,
    budget: async () => ({ allowed: true, currency: "USD" }),
    getRoute: async () => {
      calls.route += 1;
      return route();
    },
    getPrice: async () => {
      calls.price += 1;
      return { inputPerMillionMicro: 1_000_000, outputPerMillionMicro: 2_000_000, currency: "USD" };
    },
    getActivePrompts: async () => null,
    recordRun: async (r) => {
      runs.push(r);
    },
    now: () => 0,
    ...over,
  };
  const gw = createAiGateway(ports, {
    adapters: createAdapterRegistry(adapters),
    breaker: createCircuitBreaker(),
    sleep: async () => {},
    random: () => 0,
  });
  const input = {
    ctx: {
      scope: "shop" as const,
      agentKind: "customer_chat" as const,
      agentId: AGENT,
      shopId: SHOP,
      correlationId: "c1",
    },
    route: "r",
    kind: "structured" as const,
    system: "s",
    user: "u",
    schema: { type: "object" },
    schemaName: "x",
    maxOutputTokens: 100,
    validator: z.object({ a: z.number() }),
  };
  return { gw, runs, input, calls };
}

describe("computeCostMicro", () => {
  it("rounds up, integers only", () => {
    expect(
      computeCostMicro(
        { input_tokens: 1, output_tokens: 0 },
        { inputPerMillionMicro: 1, outputPerMillionMicro: 1, currency: "USD" },
      ),
    ).toBe(1);
    expect(
      computeCostMicro(
        { input_tokens: 0, output_tokens: 0 },
        { inputPerMillionMicro: 5, outputPerMillionMicro: 5, currency: "USD" },
      ),
    ).toBe(0);
    expect(
      computeCostMicro(
        { input_tokens: 1000, output_tokens: 500 },
        { inputPerMillionMicro: 1_000_000, outputPerMillionMicro: 2_000_000, currency: "USD" },
      ),
    ).toBe(2000);
  });
});

describe("AiGateway: identity and scope shape", () => {
  it("refuses a missing or malformed identity without any lookup or row", async () => {
    const { gw, runs, input, calls } = setup();
    for (const ctx of [
      { ...input.ctx, agentId: "a1" },
      { ...input.ctx, correlationId: "" },
    ]) {
      expect(await gw.call({ ...input, ctx })).toMatchObject({
        ok: false,
        status: "scope_denied",
        reason: "missing_identity",
      });
    }
    expect(runs).toHaveLength(0);
    expect(calls.route).toBe(0);
  });
  it("a shop call needs one shop and a platform call none (the platform path itself is in gateway.platform.test.ts)", async () => {
    const { gw, input } = setup();
    expect(await gw.call({ ...input, ctx: { ...input.ctx, shopId: null } })).toMatchObject({
      ok: false,
      reason: "scope_shape",
    });
    expect(await gw.call({ ...input, ctx: { ...input.ctx, shopId: "not-a-uuid" } })).toMatchObject({
      ok: false,
      reason: "scope_shape",
    });
    expect(
      await gw.call({
        ...input,
        ctx: { ...input.ctx, scope: "platform", agentKind: "company_assistant", shopId: SHOP },
      }),
    ).toMatchObject({ ok: false, reason: "scope_shape" });
  });
  it("kind image needs an image, and a structured call must not carry one", async () => {
    const { gw, runs, input } = setup();
    expect(await gw.call({ ...input, kind: "image" })).toMatchObject({
      ok: false,
      reason: "image_mismatch",
    });
    expect(await gw.call({ ...input, image: { mime: "image/png", base64: "AA==" } })).toMatchObject(
      { ok: false, reason: "image_mismatch" },
    );
    expect(runs.map((r) => r.status)).toEqual(["no_route", "no_route"]);
  });
});

describe("AiGateway: checks before the call", () => {
  it("kill switch error fails closed and the provider is never called", async () => {
    let called = 0;
    const { gw, runs, input } = setup(
      {
        isBlocked: async () => {
          throw new Error("db");
        },
      },
      [
        adapter("openai", async () => {
          called += 1;
          return answer("openai", { a: 1 })();
        }),
      ],
    );
    expect(await gw.call(input)).toMatchObject({ ok: false, status: "blocked" });
    expect(runs[0]!.status).toBe("blocked");
    expect(called).toBe(0);
  });
  it("a kill switch that says blocked refuses", async () => {
    const { gw, input } = setup({ isBlocked: async () => true });
    expect(await gw.call(input)).toMatchObject({
      ok: false,
      status: "blocked",
      reason: "kill_switch",
    });
  });
  it("budget error, no budget and a budget without currency all fail closed", async () => {
    for (const budget of [
      async () => {
        throw new Error("db");
      },
      async () => ({ allowed: false, currency: "USD" }),
      async () => ({ allowed: true, currency: null }),
    ] as GatewayPorts["budget"][]) {
      const { gw, input } = setup({ budget });
      expect(await gw.call(input)).toMatchObject({ ok: false, status: "over_budget" });
    }
  });
  it("no route, or a route read that fails, is no_route", async () => {
    expect(await setup({ getRoute: async () => null }).gw.call(setup().input)).toMatchObject({
      ok: false,
      status: "no_route",
    });
    const { gw, input } = setup({
      getRoute: async () => {
        throw new Error("db");
      },
    });
    expect(await gw.call(input)).toMatchObject({ ok: false, status: "no_route" });
  });
  it("an agent kind that the route does not list is denied", async () => {
    const { gw, input } = setup();
    expect(
      await gw.call({ ...input, ctx: { ...input.ctx, agentKind: "merchant_assistant" } }),
    ).toMatchObject({ ok: false, status: "scope_denied", reason: "kind_not_allowed" });
  });
  it("an image call on a route without vision is refused", async () => {
    const { gw, input } = setup();
    expect(
      await gw.call({ ...input, kind: "image", image: { mime: "image/png", base64: "AA==" } }),
    ).toMatchObject({ ok: false, reason: "route_without_vision" });
  });
  it("a missing primary price refuses BEFORE any provider call", async () => {
    let called = 0;
    const { gw, input } = setup({ getPrice: async () => null }, [
      adapter("openai", async () => {
        called += 1;
        return answer("openai", { a: 1 })();
      }),
    ]);
    expect(await gw.call(input)).toMatchObject({
      ok: false,
      status: "no_route",
      reason: "no_price",
    });
    expect(called).toBe(0);
  });
  it("a price in another currency than the budget refuses before the call", async () => {
    const { gw, input } = setup({
      getPrice: async () => ({
        inputPerMillionMicro: 1,
        outputPerMillionMicro: 1,
        currency: "EUR",
      }),
    });
    expect(await gw.call(input)).toMatchObject({ ok: false, reason: "currency_mismatch" });
  });
});

describe("AiGateway: the call", () => {
  it("ok path writes one run with cost and no text", async () => {
    const { gw, runs, input } = setup();
    const out = await gw.call(input);
    expect(out).toMatchObject({
      ok: true,
      costMicro: 2000,
      provider: "openai",
      routeUsed: "primary",
    });
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      status: "ok",
      costMicro: 2000,
      currency: "USD",
      inputTokens: 1000,
      outputTokens: 500,
      attempts: 1,
      agentKind: "customer_chat",
    });
    expect(JSON.stringify(runs[0])).not.toMatch(/"s"|"u"/);
  });
  it("a fallback without a usable price is dropped, so a primary failure is a plain failure", async () => {
    const fail = adapter("openai", async () => {
      throw new AiProviderError("auth", "auth", "openai");
    });
    const ok = adapter("anthropic", answer("anthropic", { a: 1 }));
    const prices = async (p: ProviderKey) =>
      p === "openai"
        ? { inputPerMillionMicro: 1, outputPerMillionMicro: 1, currency: "USD" }
        : null;
    const { gw, input } = setup(
      {
        getRoute: async () => route({ fallback: { provider: "anthropic", model: "m2" } }),
        getPrice: prices,
      },
      [fail, ok],
    );
    expect(await gw.call(input)).toMatchObject({ ok: false, status: "provider_failed" });
  });
  it("the fallback answers when the primary fails, and the cost uses the FALLBACK's price", async () => {
    const fail = adapter("openai", async () => {
      throw new AiProviderError("auth", "auth", "openai");
    });
    const ok = adapter("anthropic", answer("anthropic", { a: 1 }));
    const prices = async (p: ProviderKey) => ({
      inputPerMillionMicro: p === "openai" ? 1_000_000 : 3_000_000,
      outputPerMillionMicro: 0,
      currency: "USD",
    });
    const { gw, runs, input } = setup(
      {
        getRoute: async () => route({ fallback: { provider: "anthropic", model: "m2" } }),
        getPrice: prices,
      },
      [fail, ok],
    );
    const out = await gw.call(input);
    expect(out).toMatchObject({
      ok: true,
      routeUsed: "fallback",
      provider: "anthropic",
      costMicro: 3000,
    });
    expect(runs[0]).toMatchObject({ routeUsed: "fallback", provider: "anthropic" });
  });
  it("a provider failure is provider_failed with a reason code only", async () => {
    const fail = adapter("openai", async () => {
      throw new AiProviderError("permanent", "bad_request", "openai");
    });
    const { gw, runs, input } = setup({}, [fail]);
    const out = await gw.call(input);
    expect(out).toMatchObject({ ok: false, status: "provider_failed", reason: "bad_request" });
    expect(runs[0]).toMatchObject({
      status: "provider_failed",
      errorReason: "bad_request",
      costMicro: 0,
    });
  });
  it("odd token numbers from a provider are refused, not turned into money", async () => {
    for (const usage of [
      { input_tokens: -1, output_tokens: 0 },
      { input_tokens: 1.5, output_tokens: 0 },
      { input_tokens: Number.NaN, output_tokens: 0 },
    ]) {
      const { gw, input } = setup({}, [adapter("openai", answer("openai", { a: 1 }, usage))]);
      expect(await gw.call(input)).toMatchObject({
        ok: false,
        status: "provider_failed",
        reason: "bad_usage",
      });
    }
  });
  it("invalid provider JSON is bad_output, costs money, and never leaks the data", async () => {
    const { gw, runs, input } = setup({}, [
      adapter("openai", answer("openai", { a: "secret text" })),
    ]);
    const out = await gw.call(input);
    expect(out).toMatchObject({ ok: false, status: "bad_output", reason: "validation" });
    expect(JSON.stringify(out)).not.toContain("secret");
    expect(JSON.stringify(runs[0])).not.toContain("secret");
    expect(runs[0]!.costMicro).toBe(2000);
  });
  it("a failing run log does not change the answer", async () => {
    const { gw, input } = setup({
      recordRun: async () => {
        throw new Error("db");
      },
    });
    expect((await gw.call(input)).ok).toBe(true);
  });
  it("writes exactly one run row for every outcome after the identity check", async () => {
    const cases: Partial<GatewayPorts>[] = [
      {},
      { isBlocked: async () => true },
      { budget: async () => ({ allowed: false, currency: null }) },
      { getRoute: async () => null },
      { getPrice: async () => null },
    ];
    for (const over of cases) {
      const { gw, runs, input } = setup(over);
      await gw.call(input);
      expect(runs).toHaveLength(1);
    }
  });
});
