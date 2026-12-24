import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { en } from "../i18n/resources/en.js";
import { ur } from "../i18n/resources/ur.js";
import { LIMIT_AGENT_KINDS, LIMIT_PERIODS } from "../schemas/ai-limits.js";

// Text checks over the AI limits screen of phase 33-3A (no browser).
const panel = readFileSync(
  new URL("../../../frontend/app/ai-limits-panel.tsx", import.meta.url),
  "utf8",
);
const mobile = readFileSync(
  new URL("../../../mobile/src/components/ai-limits-panel.tsx", import.meta.url),
  "utf8",
);
const shell = readFileSync(
  new URL("../../../mobile/src/components/mobile-shell.tsx", import.meta.url),
  "utf8",
);
const page = readFileSync(
  new URL("../../../frontend/app/dashboard/ai-limits/page.tsx", import.meta.url),
  "utf8",
);
const hooks = readFileSync(new URL("../hooks/use-ai-limits.ts", import.meta.url), "utf8");
const endpoints = readFileSync(new URL("../api/ai-limits-endpoints.ts", import.meta.url), "utf8");
const bag = (r: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], r);

describe("AI limits screen (phase 33-3A)", () => {
  it("only people with ai.manage see it, and the text is shown as text", () => {
    expect(panel).toContain('activeShop.permissions.includes("ai.manage")');
    expect(panel).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
  });
  it("uses the shared hooks, never fetch or a shop id from anywhere else", () => {
    expect(panel).toContain("useAiUsage(shop.id, days)");
    expect(panel).toContain("useSetAiBudget(shop.id)");
    expect(panel).toContain("useSetAiSwitch(shop.id)");
    expect(panel).not.toMatch(/\bfetch\(/);
  });
  it("the phone panel has the same guards, hooks and texts as the web panel (33-3B)", () => {
    expect(mobile).toContain('activeShop.permissions.includes("ai.manage")');
    expect(mobile).toContain("useAiUsage(shop.id, days)");
    expect(mobile).toContain("useSetAiBudget(shop.id)");
    expect(mobile).toContain("useSetAiSwitch(shop.id)");
    expect(mobile).not.toMatch(/\bfetch\(|WebView|dangerouslySetInnerHTML/);
    expect(shell).toContain('current === "ai_limits"');
    expect(shell).toContain("<AiLimitsPanel />");
    const web = new Set([...panel.matchAll(/t\("(aiLimits\.[A-Za-z.]+)"/g)].map((m) => m[1]));
    const phone = new Set([...mobile.matchAll(/t\("(aiLimits\.[A-Za-z.]+)"/g)].map((m) => m[1]));
    for (const k of web) expect(phone.has(k), k).toBe(true);
  });
  it("the page exists, is only the panel with a title", () => {
    expect(page).toContain("<AiLimitsPanel />");
    expect(page).toContain('t("aiLimits.title")');
  });
  it("the endpoints and hooks only touch the shop's own limits routes", () => {
    expect(endpoints).toContain("/ai/limits");
    expect(endpoints).not.toMatch(/platform|admin/);
    expect(hooks).not.toMatch(/localStorage|sessionStorage/);
  });
  it("every text key the panel uses exists in English and Urdu, and Urdu differs from English", () => {
    const keys = new Set<string>();
    for (const m of panel.matchAll(/t\("(aiLimits\.[A-Za-z.]+)"/g)) keys.add(m[1]!);
    for (const k of LIMIT_AGENT_KINDS) keys.add(`aiLimits.kind.${k}`);
    for (const k of ["all"]) keys.add(`aiLimits.kind.${k}`);
    for (const p of LIMIT_PERIODS) keys.add(`aiLimits.period.${p}`);
    for (const s of [
      "ok",
      "blocked",
      "over_budget",
      "scope_denied",
      "no_route",
      "no_prompt",
      "provider_failed",
      "bad_output",
    ])
      keys.add(`aiLimits.status.${s}`);
    for (const e of ["money", "per_call_above_limit", "steps"]) keys.add(`aiLimits.errors.${e}`);
    keys.add("nav.ai_limits");
    expect(keys.size).toBeGreaterThan(40);
    for (const k of keys) {
      const e = bag(en, k);
      const u = bag(ur, k);
      expect(typeof e, `en ${k}`).toBe("string");
      expect(typeof u, `ur ${k}`).toBe("string");
      expect(u, `ur differs ${k}`).not.toBe(e);
    }
  });
  it("the status texts cover every status the gateway writes", () => {
    const migration = readFileSync(
      new URL(
        "../../../supabase/migrations/20261121130000_ai_runs_prompt_versions.sql",
        import.meta.url,
      ),
      "utf8",
    );
    const list = /check \(status in \(([^)]*)\)\)/.exec(migration)?.[1] ?? "";
    const statuses = [...list.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
    expect(statuses.length).toBe(8);
    for (const s of statuses) expect(typeof bag(en, `aiLimits.status.${s}`), s).toBe("string");
  });
});
