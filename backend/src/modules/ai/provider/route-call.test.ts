import { describe, expect, it } from "vitest";
import { createCircuitBreaker } from "./circuit-breaker.js";
import { createAdapterRegistry } from "./registry.js";
import { AiRouteError, callWithFallback } from "./route-call.js";
import type { RouteTarget } from "./route-call.js";
import { AiProviderError } from "./types.js";
import type { AIProviderAdapter, ProviderKey } from "./types.js";

const fakeAdapter = (key: ProviderKey): AIProviderAdapter => ({
  key,
  capabilities: {
    structuredOutput: true,
    nativeStructuredOutput: true,
    vision: true,
    audio: false,
  },
  extractStructured: () => Promise.reject(new Error("not used")),
  describeImage: () => Promise.reject(new Error("not used")),
  transcribe: () => Promise.reject(new Error("not used")),
});

const P: RouteTarget = { provider: "openai", model: "m-primary" };
const F: RouteTarget = { provider: "gemini", model: "m-fallback" };

function setup(o: { providers?: ProviderKey[]; threshold?: number } = {}) {
  const sleeps: number[] = [];
  const breaker = createCircuitBreaker({ threshold: o.threshold ?? 5 });
  const adapters = createAdapterRegistry((o.providers ?? ["openai", "gemini"]).map(fakeAdapter));
  const deps = {
    adapters,
    breaker,
    sleep: (ms: number) => Promise.resolve(void sleeps.push(ms)),
    random: () => 0,
  };
  return { deps, sleeps, breaker };
}
const transient = (p: ProviderKey = "openai", retryAfter: number | null = null) =>
  new AiProviderError("transient", "server", p, 503, retryAfter);

describe("callWithFallback", () => {
  it("uses the primary when it works", async () => {
    const { deps } = setup();
    const out = await callWithFallback(deps, { primary: P, fallback: F }, (_a, model) =>
      Promise.resolve(model),
    );
    expect(out).toMatchObject({ result: "m-primary", routeUsed: "primary", attempts: 1 });
  });

  it("retries a transient error with a doubling wait (2 s, then 4 s) and then succeeds", async () => {
    const { deps, sleeps } = setup();
    let n = 0;
    const out = await callWithFallback(deps, { primary: P, fallback: F }, () =>
      ++n < 3 ? Promise.reject(transient()) : Promise.resolve("ok"),
    );
    expect(out).toMatchObject({ result: "ok", routeUsed: "primary", attempts: 3 });
    expect(sleeps).toEqual([2000, 4000]);
  });

  it("waits for a provider's Retry-After when it is longer", async () => {
    const { deps, sleeps } = setup();
    let n = 0;
    await callWithFallback(deps, { primary: P, fallback: null }, () =>
      ++n < 2 ? Promise.reject(transient("openai", 9)) : Promise.resolve("ok"),
    );
    expect(sleeps).toEqual([9000]);
  });

  it("goes to the fallback after the primary ran out of tries", async () => {
    const { deps } = setup();
    const out = await callWithFallback(deps, { primary: P, fallback: F }, (_a, model) =>
      model === "m-primary" ? Promise.reject(transient()) : Promise.resolve("from-fallback"),
    );
    expect(out).toMatchObject({
      result: "from-fallback",
      routeUsed: "fallback",
      target: F,
      attempts: 4,
    });
  });

  it("does not retry or fall back on a permanent error: the same request would fail again", async () => {
    const { deps } = setup();
    let calls = 0;
    const err = await callWithFallback(deps, { primary: P, fallback: F }, () => {
      calls += 1;
      return Promise.reject(new AiProviderError("permanent", "bad_request", "openai", 400));
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AiRouteError);
    expect((err as AiRouteError).kind).toBe("permanent");
    expect((err as AiRouteError).fallback).toBeNull();
    expect(calls).toBe(1);
  });

  it("an auth error does not retry but still tries the fallback", async () => {
    const { deps, sleeps } = setup();
    const out = await callWithFallback(deps, { primary: P, fallback: F }, (_a, model) =>
      model === "m-primary"
        ? Promise.reject(new AiProviderError("auth", "auth", "openai", 401))
        : Promise.resolve("ok"),
    );
    expect(out).toMatchObject({ routeUsed: "fallback", attempts: 2 });
    expect(sleeps).toEqual([]);
  });

  it("a provider without an adapter (no key) goes straight to the fallback with no call", async () => {
    const { deps } = setup({ providers: ["gemini"] });
    const out = await callWithFallback(deps, { primary: P, fallback: F }, (_a, model) =>
      Promise.resolve(model),
    );
    expect(out).toMatchObject({ result: "m-fallback", routeUsed: "fallback", attempts: 1 });
  });

  it("with no fallback the failure is thrown with its cause", async () => {
    const { deps } = setup();
    const err = (await callWithFallback(deps, { primary: P, fallback: null }, () =>
      Promise.reject(transient()),
    ).catch((e: unknown) => e)) as AiRouteError;
    expect(err).toBeInstanceOf(AiRouteError);
    expect(err.primary.reason).toBe("server");
    expect(err.attempts).toBe(3);
  });

  it("when both fail, both causes are kept", async () => {
    const { deps } = setup();
    const err = (await callWithFallback(deps, { primary: P, fallback: F }, (_a, model) =>
      Promise.reject(
        model === "m-primary" ? transient() : new AiProviderError("auth", "auth", "gemini", 403),
      ),
    ).catch((e: unknown) => e)) as AiRouteError;
    expect(err.primary.kind).toBe("transient");
    expect(err.fallback?.kind).toBe("auth");
    expect(err.message).not.toMatch(/key|token/i);
  });

  it("an open circuit is skipped without a call, so the fallback starts at once", async () => {
    const { deps, breaker } = setup({ threshold: 1 });
    breaker.failure("openai:m-primary");
    const models: string[] = [];
    const out = await callWithFallback(deps, { primary: P, fallback: F }, (_a, model) => {
      models.push(model);
      return Promise.resolve("ok");
    });
    expect(models).toEqual(["m-fallback"]);
    expect(out.routeUsed).toBe("fallback");
  });

  it("failures of a target feed its breaker; a permanent error does not", async () => {
    const { deps, breaker } = setup({ threshold: 3 });
    await callWithFallback(deps, { primary: P, fallback: null }, () =>
      Promise.reject(transient()),
    ).catch(() => undefined);
    expect(breaker.state("openai:m-primary")).toBe("open");
    const s2 = setup({ threshold: 1 });
    await callWithFallback(s2.deps, { primary: P, fallback: null }, () =>
      Promise.reject(new AiProviderError("permanent", "bad_request", "openai", 400)),
    ).catch(() => undefined);
    expect(s2.breaker.state("openai:m-primary")).toBe("closed");
  });

  it("lets a programming error through unchanged", async () => {
    const { deps } = setup();
    await expect(
      callWithFallback(deps, { primary: P, fallback: F }, () =>
        Promise.reject(new TypeError("bug")),
      ),
    ).rejects.toBeInstanceOf(TypeError);
  });
});

describe("registry", () => {
  it("refuses a provider registered twice or an unknown key", () => {
    expect(() => createAdapterRegistry([fakeAdapter("openai"), fakeAdapter("openai")])).toThrow(
      /twice/,
    );
    expect(() =>
      createAdapterRegistry([{ ...fakeAdapter("openai"), key: "other" as ProviderKey }]),
    ).toThrow(/not a known/);
  });
});
