import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { loadConfig } from "../../../config.js";
import { adaptersFromConfig, withProviderOverride } from "./from-config.js";

// Phase 152: the staging-only address override (AI_PROVIDER_BASE_URL_OVERRIDE) for the load test of scenario (c).
const seen: string[] = [];
const recorder = (async (input: unknown) => (
  seen.push(String(input)),
  new Response("{}")
)) as unknown as typeof fetch;

describe("AI provider address override (staging only)", () => {
  it("sends a call meant for a real provider to the override address, keeping path and query", async () => {
    seen.length = 0;
    const f = withProviderOverride(recorder, "http://127.0.0.1:8089");
    await f("https://api.openai.com/v1/chat/completions", { method: "POST" });
    await f("https://api.anthropic.com/v1/messages");
    await f("https://generativelanguage.googleapis.com/v1beta/models/m:generateContent?key=abc");
    expect(seen).toEqual([
      "http://127.0.0.1:8089/v1/chat/completions",
      "http://127.0.0.1:8089/v1/messages",
      "http://127.0.0.1:8089/v1beta/models/m:generateContent?key=abc",
    ]);
  });
  it("does not touch a call to any other host", async () => {
    seen.length = 0;
    await withProviderOverride(recorder, "http://127.0.0.1:8089")("https://example.com/x");
    expect(seen).toEqual(["https://example.com/x"]);
  });
  it("adapters use the override only when it is set", () => {
    expect(adaptersFromConfig({ OPENAI_API_KEY: "k".repeat(24) }).map((a) => a.key)).toEqual([
      "openai",
    ]);
    expect(
      adaptersFromConfig({
        OPENAI_API_KEY: "k".repeat(24),
        AI_PROVIDER_BASE_URL_OVERRIDE: "http://127.0.0.1:8089",
      }).map((a) => a.key),
    ).toEqual(["openai"]);
  });
  it("the setting is accepted outside production and refused in production", () => {
    expect(
      loadConfig({
        NODE_ENV: "test",
        LOG_LEVEL: "silent",
        AI_PROVIDER_BASE_URL_OVERRIDE: "http://127.0.0.1:8089",
      }).AI_PROVIDER_BASE_URL_OVERRIDE,
    ).toBe("http://127.0.0.1:8089");
    let issues: string[] = [];
    try {
      loadConfig({
        NODE_ENV: "production",
        AI_PROVIDER_BASE_URL_OVERRIDE: "http://127.0.0.1:8089",
      });
    } catch (e) {
      issues = e instanceof ZodError ? e.issues.map((i) => i.path.join(".")) : [];
    }
    expect(issues).toContain("AI_PROVIDER_BASE_URL_OVERRIDE");
    let none: string[] = [];
    try {
      loadConfig({ NODE_ENV: "production" });
    } catch (e) {
      none = e instanceof ZodError ? e.issues.map((i) => i.path.join(".")) : [];
    }
    expect(none).not.toContain("AI_PROVIDER_BASE_URL_OVERRIDE");
  });
});
