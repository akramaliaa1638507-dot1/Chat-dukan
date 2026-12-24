import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { en } from "../i18n/resources/en.js";
import { ur } from "../i18n/resources/ur.js";
import { MEMORY_KINDS } from "./rules.js";

// Text checks over the memory screens of phase 33B-3e (web) and 33B-3f (phone). No browser.
const panel = readFileSync(
  new URL("../../../frontend/app/memory-panel.tsx", import.meta.url),
  "utf8",
);
const page = readFileSync(
  new URL("../../../frontend/app/dashboard/assistant/page.tsx", import.meta.url),
  "utf8",
);
const mobile = readFileSync(
  new URL("../../../mobile/src/components/memory-panel.tsx", import.meta.url),
  "utf8",
);
const shell = readFileSync(
  new URL("../../../mobile/src/components/mobile-shell.tsx", import.meta.url),
  "utf8",
);
const hooks = readFileSync(new URL("../hooks/use-ai-memory.ts", import.meta.url), "utf8");
const endpoints = readFileSync(new URL("../api/ai-memory-endpoints.ts", import.meta.url), "utf8");
const bag = (r: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], r);

describe("memory screen (phase 33B-3e, web)", () => {
  it("only people with ai.use see it, only ai.manage sees the write controls, text is shown as text", () => {
    expect(panel).toContain('activeShop.permissions.includes("ai.use")');
    expect(panel).toContain('shop.permissions.includes("ai.manage")');
    expect(panel).not.toMatch(/dangerouslySetInnerHTML|innerHTML|\bfetch\(/);
  });
  it("uses the shared hooks and the SAME shared text check as the server", () => {
    for (const h of [
      "useMemoryItems(shop.id)",
      "useAddMemory(shop.id)",
      "useUpdateMemory(shop.id)",
      "useDeleteMemory(shop.id)",
      "checkMemoryText(text)",
    ])
      expect(panel).toContain(h);
    expect(panel).toContain("content: checked.text");
  });
  it("a delete asks first", () => {
    expect(panel).toContain("askId");
    expect(panel).toContain('t("aiMemory.deleteAsk")');
  });
  it("the page shows the panel under the chat", () => {
    expect(page).toContain("<MemoryPanel />");
  });
  it("the endpoints touch only the shop's memory route and the hooks keep nothing in browser storage", () => {
    expect(endpoints).toContain("/ai/memory");
    expect(endpoints).not.toMatch(/platform|admin/);
    expect(hooks).not.toMatch(/localStorage|sessionStorage/);
  });
  it("every text key the panel uses exists in English and Urdu, and the problems and kinds are all covered", () => {
    const keys = [...panel.matchAll(/t\("(aiMemory\.[A-Za-z.]+)"/g)].map((m) => m[1] as string);
    for (const k of keys) {
      expect(typeof bag(en, k), `en ${k}`).toBe("string");
      expect(typeof bag(ur, k), `ur ${k}`).toBe("string");
    }
    for (const k of MEMORY_KINDS)
      for (const r of [en, ur]) expect(typeof bag(r, `aiMemory.kinds.${k}`)).toBe("string");
    for (const p of [
      "too_short",
      "too_long",
      "looks_like_email",
      "looks_like_number",
      "looks_like_secret",
    ])
      for (const r of [en, ur]) expect(typeof bag(r, `aiMemory.problems.${p}`), p).toBe("string");
    for (const e of ["memory_not_found", "memory_exists", "memory_full"])
      for (const r of [en, ur]) expect(typeof bag(r, `errors.${e}`), e).toBe("string");
  });
  it("the phone panel has the same guards, hooks, check and texts as the web panel (33B-3f)", () => {
    expect(mobile).toContain('activeShop.permissions.includes("ai.use")');
    expect(mobile).toContain('shop.permissions.includes("ai.manage")');
    for (const h of [
      "useMemoryItems(shop.id)",
      "useAddMemory(shop.id)",
      "useUpdateMemory(shop.id)",
      "useDeleteMemory(shop.id)",
      "checkMemoryText(text)",
      "content: checked.text",
      "askId",
    ])
      expect(mobile).toContain(h);
    expect(mobile).not.toMatch(/\bfetch\(|WebView|dangerouslySetInnerHTML/);
    const web = new Set([...panel.matchAll(/t\("(aiMemory\.[A-Za-z.]+)"/g)].map((m) => m[1]));
    const phone = new Set([...mobile.matchAll(/t\("(aiMemory\.[A-Za-z.]+)"/g)].map((m) => m[1]));
    for (const k of web) expect(phone.has(k), k).toBe(true);
    expect(shell).toContain("<MemoryPanel />");
    expect(shell).toContain('current === "assistant"');
  });
});
