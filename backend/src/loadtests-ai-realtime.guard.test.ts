import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FALLBACK_TEXT } from "./modules/ai/reply/fallback.js";

// Phase 152: text checks over scenarios (c) and (d) of the load tests. They fail when the slowdown SQL stops matching the fixed reply texts of the code, when the realtime script drifts from the
// channel the dashboard really uses, or when the mock provider or the staging override loses its safety.
const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

describe("load tests, phase 152", () => {
  it("the slowdown SQL names exactly the three fixed fallback texts of the reply code", () => {
    const sql = read("loadtests/verify/ai-slowdown.sql");
    for (const text of Object.values(FALLBACK_TEXT)) expect(sql).toContain(`'${text}'`);
    expect(sql).toContain("direction = 'out'");
  });
  it("the realtime script joins the private inbox channel the web app uses", () => {
    const script = read("loadtests/realtime-hold.js");
    expect(read("shared/src/realtime/adapter.ts")).toContain("`shop:${shopId}:inbox`");
    expect(script).toContain("`realtime:shop:${t.shop_id}:inbox`");
    expect(script).toContain("private: true");
    expect(read("frontend/lib/realtime.ts")).toContain("config: { private: true }");
    expect(script).toContain('event: "phx_join"');
    expect(script).toContain('topic: "phoenix", event: "heartbeat"');
    expect(script).not.toMatch(/(ANON_KEY|access_token)\s*=\s*["'`][^"'`]{10,}/);
  });
  it("the mock provider listens on the local machine by default, knows four modes and never calls out", () => {
    const mock = read("loadtests/mock-provider/server.mjs");
    expect(mock).toContain('process.env.HOST ?? "127.0.0.1"');
    for (const m of ["empty", "slow", "error", "hang"]) expect(mock).toContain(`"${m}"`);
    expect(mock).not.toMatch(/fetch\(|https?\.request|node:https/);
  });
  it("the staging override is refused in production and only rewrites the three provider hosts", () => {
    expect(read("backend/src/config.ts")).toContain(
      'message: "AI_PROVIDER_BASE_URL_OVERRIDE cannot be set in production"',
    );
    const f = read("backend/src/modules/ai/provider/from-config.ts");
    expect(f).toContain(
      'new Set(["api.openai.com", "api.anthropic.com", "generativelanguage.googleapis.com"])',
    );
    expect(f).toContain("PROVIDER_HOSTS.has(u.hostname)");
  });
  it("the token list stays out of git", () => {
    expect(read(".gitignore")).toContain("loadtests/data/realtime-tokens.json");
  });
});
