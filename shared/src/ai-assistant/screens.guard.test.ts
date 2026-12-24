import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { en } from "../i18n/resources/en.js";
import { ur } from "../i18n/resources/ur.js";
import { NAV_ITEMS } from "../navigation/nav.js";

// Text checks over the merchant assistant screens of phase 33B-3a (web) and 33B-3b (phone). No browser, no phone.
const panel = readFileSync(
  new URL("../../../frontend/app/assistant-panel.tsx", import.meta.url),
  "utf8",
);
const mobile = readFileSync(
  new URL("../../../mobile/src/components/assistant-panel.tsx", import.meta.url),
  "utf8",
);
const shell = readFileSync(
  new URL("../../../mobile/src/components/mobile-shell.tsx", import.meta.url),
  "utf8",
);
const page = readFileSync(
  new URL("../../../frontend/app/dashboard/assistant/page.tsx", import.meta.url),
  "utf8",
);
const hooks = readFileSync(new URL("../hooks/use-ai-assistant.ts", import.meta.url), "utf8");
const endpoints = readFileSync(
  new URL("../api/ai-assistant-endpoints.ts", import.meta.url),
  "utf8",
);
const bag = (r: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], r);

describe("assistant screen (phase 33B-3a)", () => {
  it("only people with ai.use see it, and the text is shown as text", () => {
    expect(panel).toContain('activeShop.permissions.includes("ai.use")');
    expect(panel).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
  });
  it("uses the shared hooks, never fetch, and the shop id only from the active shop", () => {
    expect(panel).toContain("useAssistantMessages(shopId, thread.id)");
    expect(panel).toContain("useSendAssistantMessage(shopId, thread.id)");
    expect(panel).toContain("useCreateAssistantThread(shop.id)");
    expect(panel).not.toMatch(/\bfetch\(/);
  });
  it("a send makes ONE key per message and reuses it for a retry of the same text", () => {
    expect(panel).toContain("key ?? newIdempotencyKey()");
    expect(panel).not.toContain("crypto.randomUUID");
    expect(panel).toContain("setKey(null)");
  });
  it("the phone panel has the same guards, hooks, key rule and texts as the web panel (33B-3b)", () => {
    expect(mobile).toContain('activeShop.permissions.includes("ai.use")');
    expect(mobile).toContain("useAssistantMessages(shopId, thread.id)");
    expect(mobile).toContain("useSendAssistantMessage(shopId, thread.id)");
    expect(mobile).toContain("useCreateAssistantThread(shop.id)");
    expect(mobile).toContain("key ?? newIdempotencyKey()");
    expect(mobile).toContain("setKey(null)");
    expect(mobile).not.toMatch(/\bfetch\(|WebView|dangerouslySetInnerHTML|crypto\.randomUUID/);
    expect(shell).toContain('current === "assistant"');
    expect(shell).toContain("<AssistantPanel />");
    const web = new Set([...panel.matchAll(/t\("(aiAssistant\.[A-Za-z.]+)"/g)].map((m) => m[1]));
    const phone = new Set([...mobile.matchAll(/t\("(aiAssistant\.[A-Za-z.]+)"/g)].map((m) => m[1]));
    for (const k of web) expect(phone.has(k), k).toBe(true);
  });
  it("the menu entry is on both web and phone", () => {
    expect(NAV_ITEMS.find((i) => i.key === "assistant")?.platforms).toEqual(["web", "mobile"]);
  });
  it("the page is only the panel with a title, and the menu entry needs ai.use", () => {
    expect(page).toContain("<AssistantPanel />");
    expect(page).toContain('t("aiAssistant.title")');
    const item = NAV_ITEMS.find((i) => i.key === "assistant");
    expect(item?.permission).toBe("ai.use");
    expect(item?.path).toBe("/dashboard/assistant");
  });
  it("the endpoints only touch the shop's own assistant routes; the hooks keep nothing in browser storage and stop polling", () => {
    expect(endpoints).toContain("/ai/assistant");
    expect(endpoints).not.toMatch(/platform|admin/);
    expect(hooks).not.toMatch(/localStorage|sessionStorage/);
    expect(hooks).toContain("pollDelay(");
  });
  it("every text key the panel uses exists in English and Urdu, and Urdu differs from English", () => {
    const keys = new Set<string>(["nav.assistant"]);
    for (const m of panel.matchAll(/t\("(aiAssistant\.[A-Za-z.]+)"/g)) keys.add(m[1]!);
    for (const e of [
      "thread_not_found",
      "thread_archived",
      "thread_full",
      "assistant_unavailable",
      "message_conflict",
    ])
      keys.add(`errors.${e}`);
    expect(keys.size).toBeGreaterThan(20);
    for (const k of keys) {
      const e = bag(en, k);
      const u = bag(ur, k);
      expect(typeof e, k).toBe("string");
      expect(typeof u, k).toBe("string");
      expect(u, k).not.toBe(e);
    }
  });
});
