import { describe, expect, it } from "vitest";
import { createAiGateway } from "./gateway.js";
import { AUDIO_MAX_BYTES, computeAudioCostMicro, estimateAudioSeconds } from "./cost.js";
import { AiProviderError, createAdapterRegistry } from "../provider/index.js";
import { createCircuitBreaker } from "../provider/circuit-breaker.js";
import type { AIProviderAdapter, ProviderKey, TranscribeResult } from "../provider/index.js";
import type { AudioRouteRow, GatewayPorts, ModelPrice, RunRecord } from "./types.js";

/** Phase 31A: the audio call of the gateway, with fakes only (no database, no provider). */
const AGENT = "11111111-1111-4111-8111-111111111111";
const SHOP = "22222222-2222-4222-8222-222222222222";
const SECRET = "the customer said a private thing";

const adapter = (key: ProviderKey, run: () => Promise<TranscribeResult>): AIProviderAdapter => ({
  key,
  capabilities: {
    structuredOutput: false,
    nativeStructuredOutput: false,
    vision: false,
    audio: true,
  },
  extractStructured: () => Promise.reject(new Error("not used")),
  describeImage: () => Promise.reject(new Error("not used")),
  transcribe: run,
});
const says = (key: ProviderKey, text: string) => async (): Promise<TranscribeResult> => ({
  text,
  model: "w",
  provider: key,
});
const audioRoute = (over: Partial<AudioRouteRow> = {}): AudioRouteRow => ({
  primary: { provider: "openai", model: "w1" },
  fallback: null,
  allowedKinds: ["customer_chat"],
  ...over,
});
const price = (over: Partial<ModelPrice> = {}): ModelPrice => ({
  inputPerMillionMicro: 0,
  outputPerMillionMicro: 0,
  audioPerMinuteMicro: 6000,
  currency: "USD",
  ...over,
});

function setup(
  over: Partial<GatewayPorts> = {},
  adapters: AIProviderAdapter[] = [adapter("openai", says("openai", SECRET))],
) {
  const runs: RunRecord[] = [];
  const ports: GatewayPorts = {
    isBlocked: async () => false,
    budget: async () => ({ allowed: true, currency: "USD" }),
    getRoute: async () => null,
    getAudioRoute: async () => audioRoute(),
    getPrice: async () => price(),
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
    route: "voice_transcribe",
    audio: { mime: "audio/ogg", filename: "note.ogg", bytes: new Uint8Array(90_000) },
  };
  return { gw, runs, input };
}

describe("audio cost helpers", () => {
  it("estimates seconds from the file size, rounded up, never zero for a real file", () => {
    expect(estimateAudioSeconds(0)).toBe(0);
    expect(estimateAudioSeconds(-5)).toBe(0);
    expect(estimateAudioSeconds(1)).toBe(1);
    expect(estimateAudioSeconds(1500)).toBe(1);
    expect(estimateAudioSeconds(1501)).toBe(2);
    expect(estimateAudioSeconds(90_000)).toBe(60);
  });
  it("cost is integer money rounded up", () => {
    expect(computeAudioCostMicro(60, 6000)).toBe(6000);
    expect(computeAudioCostMicro(1, 6000)).toBe(100);
    expect(computeAudioCostMicro(1, 1)).toBe(1);
    expect(computeAudioCostMicro(0, 6000)).toBe(0);
  });
});

describe("AiGateway.transcribe", () => {
  it("returns the text, the estimated cost and writes one ok row that holds no text", async () => {
    const { gw, runs, input } = setup();
    const out = await gw.transcribe(input);
    expect(out).toMatchObject({
      ok: true,
      text: SECRET,
      costMicro: 6000,
      audioSeconds: 60,
      provider: "openai",
      model: "w1",
      routeUsed: "primary",
    });
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      status: "ok",
      audioSeconds: 60,
      costMicro: 6000,
      inputTokens: 0,
      outputTokens: 0,
      route: "voice_transcribe",
      currency: "USD",
    });
    expect(JSON.stringify(runs)).not.toContain("private thing");
  });

  it("an empty text is a valid answer", async () => {
    const { gw, input } = setup({}, [adapter("openai", says("openai", ""))]);
    expect(await gw.transcribe(input)).toMatchObject({ ok: true, text: "" });
  });

  it("refuses a bad identity without a row", async () => {
    const { gw, runs, input } = setup();
    expect(await gw.transcribe({ ...input, ctx: { ...input.ctx, agentId: "a1" } })).toMatchObject({
      ok: false,
      reason: "missing_identity",
    });
    expect(await gw.transcribe({ ...input, ctx: { ...input.ctx, shopId: null } })).toMatchObject({
      ok: false,
      reason: "scope_shape",
    });
    expect(
      await gw.transcribe({
        ...input,
        ctx: { ...input.ctx, scope: "platform", agentKind: "company_assistant", shopId: null },
      }),
    ).toMatchObject({ ok: false, reason: "platform_no_audio" });
    expect(runs).toHaveLength(0);
  });

  it("the kill switch and the budget fail closed, with a row each", async () => {
    const a = setup({
      isBlocked: async () => {
        throw new Error("db");
      },
    });
    expect(await a.gw.transcribe(a.input)).toMatchObject({
      ok: false,
      status: "blocked",
      reason: "kill_switch",
    });
    expect(a.runs[0]).toMatchObject({ status: "blocked" });
    const b = setup({ budget: async () => ({ allowed: false, currency: null }) });
    expect(await b.gw.transcribe(b.input)).toMatchObject({ ok: false, status: "over_budget" });
  });

  it("an empty or too large file is refused before any lookup of a route", async () => {
    let looked = 0;
    const { gw, input } = setup({
      getAudioRoute: async () => {
        looked += 1;
        return audioRoute();
      },
    });
    expect(
      await gw.transcribe({ ...input, audio: { ...input.audio, bytes: new Uint8Array(0) } }),
    ).toMatchObject({ ok: false, status: "scope_denied", reason: "audio_size" });
    expect(
      await gw.transcribe({
        ...input,
        audio: {
          ...input.audio,
          bytes: { byteLength: AUDIO_MAX_BYTES + 1 } as unknown as Uint8Array,
        },
      }),
    ).toMatchObject({ ok: false, reason: "audio_size" });
    expect(looked).toBe(0);
  });

  it("a gateway without an audio port and a missing route both refuse", async () => {
    const a = setup();
    const noPort = createAiGateway(
      {
        isBlocked: async () => false,
        budget: async () => ({ allowed: true, currency: "USD" }),
        getRoute: async () => null,
        getPrice: async () => price(),
        getActivePrompts: async () => null,
        recordRun: async (r) => {
          a.runs.push(r);
        },
        now: () => 0,
      },
      {
        adapters: createAdapterRegistry([adapter("openai", says("openai", "x"))]),
        breaker: createCircuitBreaker(),
      },
    );
    expect(await noPort.transcribe(a.input)).toMatchObject({
      ok: false,
      status: "no_route",
      reason: "no_audio_route",
    });
    const b = setup({ getAudioRoute: async () => null });
    expect(await b.gw.transcribe(b.input)).toMatchObject({
      ok: false,
      status: "no_route",
      reason: "no_route",
    });
  });

  it("only the agent kinds of the route may use it", async () => {
    const { gw, input } = setup({
      getAudioRoute: async () => audioRoute({ allowedKinds: ["merchant_assistant"] }),
    });
    expect(await gw.transcribe(input)).toMatchObject({
      ok: false,
      status: "scope_denied",
      reason: "kind_not_allowed",
    });
  });

  it("no price, no audio price and another currency each mean no call", async () => {
    let called = 0;
    const counting = [
      adapter("openai", async () => {
        called += 1;
        return { text: "x", model: "w", provider: "openai" };
      }),
    ];
    const none = setup({ getPrice: async () => null }, counting);
    expect(await none.gw.transcribe(none.input)).toMatchObject({
      ok: false,
      status: "no_route",
      reason: "no_price",
    });
    const noAudio = setup({ getPrice: async () => price({ audioPerMinuteMicro: null }) }, counting);
    expect(await noAudio.gw.transcribe(noAudio.input)).toMatchObject({
      ok: false,
      reason: "no_audio_price",
    });
    const eur = setup({ getPrice: async () => price({ currency: "EUR" }) }, counting);
    expect(await eur.gw.transcribe(eur.input)).toMatchObject({
      ok: false,
      reason: "currency_mismatch",
    });
    expect(called).toBe(0);
  });

  it("a failing primary (a key problem, not a bad request) falls back and the cost uses the price of the fallback", async () => {
    const adapters = [
      adapter("openai", () => Promise.reject(new AiProviderError("auth", "auth", "openai", 401))),
      adapter("gemini", says("gemini", "ok text")),
    ];
    const { gw, runs, input } = setup(
      {
        getAudioRoute: async () => audioRoute({ fallback: { provider: "gemini", model: "g1" } }),
        getPrice: async (provider) =>
          price({ audioPerMinuteMicro: provider === "gemini" ? 12000 : 6000 }),
      },
      adapters,
    );
    const out = await gw.transcribe(input);
    expect(out).toMatchObject({
      ok: true,
      text: "ok text",
      routeUsed: "fallback",
      provider: "gemini",
      costMicro: 12000,
    });
    expect(runs[0]).toMatchObject({ routeUsed: "fallback", costMicro: 12000 });
  });

  it("a fallback without an audio price is dropped, not used", async () => {
    const adapters = [
      adapter("openai", () => Promise.reject(new AiProviderError("auth", "auth", "openai", 401))),
      adapter("gemini", says("gemini", "never")),
    ];
    const { gw, input } = setup(
      {
        getAudioRoute: async () => audioRoute({ fallback: { provider: "gemini", model: "g1" } }),
        getPrice: async (provider) =>
          price({ audioPerMinuteMicro: provider === "gemini" ? null : 6000 }),
      },
      adapters,
    );
    expect(await gw.transcribe(input)).toMatchObject({ ok: false, status: "provider_failed" });
  });

  it("a provider failure is a provider_failed row with a reason code and no provider text", async () => {
    const { gw, runs, input } = setup({}, [
      adapter("openai", () =>
        Promise.reject(new AiProviderError("permanent", "bad_request", "openai", 400)),
      ),
    ]);
    expect(await gw.transcribe(input)).toMatchObject({
      ok: false,
      status: "provider_failed",
      reason: "bad_request",
    });
    expect(runs[0]).toMatchObject({
      status: "provider_failed",
      errorReason: "bad_request",
      costMicro: 0,
    });
  });
});
