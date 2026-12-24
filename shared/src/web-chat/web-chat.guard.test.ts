import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { en } from "../i18n/resources/en.js";
import { ur } from "../i18n/resources/ur.js";
import { flat } from "../flat-source.js";

// Text checks over the web side of the website chat (phase 21): the script a merchant pastes, the headers that let the chat window be
// framed, the chat window and the switch screen. They fail when somebody lets the script send data, frames the whole app, shows
// visitor text as markup, or gives the chat window the sign-in machinery.
const web = new URL("../../../frontend/", import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, web), "utf8");
const widgetJs = read("public/widget.js");
const nextConfig = read("next.config.mjs");
const providers = read("app/providers.tsx");
const chat = read("app/widget-chat.tsx");
const panel = read("app/web-chat-panel.tsx");
const get = (obj: unknown, path: string) =>
  path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);

describe("public/widget.js (the one line a merchant pastes)", () => {
  it("sends no data anywhere and builds no markup from text", () => {
    expect(widgetJs).not.toMatch(
      /fetch\(|XMLHttpRequest|sendBeacon|WebSocket|innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|localStorage|sessionStorage|document\.cookie/,
    );
  });

  it("refuses a shop name that is not a well formed slug", () => {
    expect(widgetJs).toContain("/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(slug)");
  });

  it("the chat runs in an iframe from the ChatDukan address taken from the script's own address", () => {
    expect(widgetJs).toContain('document.createElement("iframe")');
    expect(widgetJs).toContain("new URL(script.src, window.location.href).origin");
    expect(widgetJs).toContain('origin + "/widget/" + encodeURIComponent(slug)');
  });

  it("believes a message only from its own iframe and from the ChatDukan address", () => {
    expect(widgetJs).toContain("event.source !== frame.contentWindow || event.origin !== origin");
  });

  it("can only be started once per page", () => {
    expect(widgetJs).toContain("window.__chatdukanWidget");
  });
});

describe("headers", () => {
  it("every path except /widget/ stays protected against framing", () => {
    expect(nextConfig).toContain(
      'source: "/((?!widget/).*)", headers: [{ key: "X-Frame-Options", value: "DENY" }]',
    );
    // the general rule no longer carries it (it would apply to the chat window too)
    const general = nextConfig.slice(
      nextConfig.indexOf('source: "/:path*"'),
      nextConfig.indexOf("]", nextConfig.indexOf('source: "/:path*"')),
    );
    expect(general).not.toContain("X-Frame-Options");
    expect(general).toContain("X-Content-Type-Options");
    expect(general).toContain("Strict-Transport-Security");
  });

  it("only the chat window may be framed, and it says so itself", () => {
    expect(flat(nextConfig)).toContain(
      flat(
        'source: "/widget/:path*", headers: [{ key: "Content-Security-Policy", value: "frame-ancestors *" }]',
      ),
    );
    expect((nextConfig.match(/frame-ancestors/g) ?? []).length).toBe(2); // one in the comment, one in the header
  });

  it("the layout keeps the chat window out of search engines and hides the merchant's page address", () => {
    const layout = read("app/widget/[slug]/layout.tsx");
    expect(layout).toContain("robots: { index: false, follow: false }");
    expect(layout).toContain('referrer: "no-referrer"');
  });
});

describe("the chat window", () => {
  it("does not start the sign-in machinery (providers skip /widget/)", () => {
    expect(providers).toContain('pathname?.startsWith("/widget/")');
    expect(providers.indexOf('pathname?.startsWith("/widget/")')).toBeLessThan(
      providers.indexOf("<QueryClientProvider"),
    );
    expect(chat).not.toMatch(
      /supabase|useAuth|AuthProvider|ApiClientProvider|useApiClient|useActiveShop/,
    );
  });

  it("uses its own client whose only credential is the visitor token", () => {
    expect(chat).toContain("createApiClient({ baseUrl, getAccessToken: () => tokenRef.current })");
  });

  it("shows visitor and shop text as plain text, never as markup", () => {
    expect(chat).not.toMatch(/dangerouslySetInnerHTML|innerHTML|WebView|eval\(/);
    expect(chat).toContain("{m.text}");
  });

  it("a retry sends the same message id (the shop receives the message once)", () => {
    expect(chat).toContain("pendingId.current ?? crypto.randomUUID()");
    expect(chat.indexOf("pendingId.current = null")).toBeGreaterThan(
      chat.indexOf("await attempt()"),
    );
  });

  it("an expired session starts a new visitor, and the page polls only while visible", () => {
    expect(chat).toContain("ensureSession(true)");
    expect(chat).toContain('document.visibilityState === "visible"');
  });

  it("blocked storage does not break the chat", () => {
    expect((chat.match(/catch \{/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });
});

describe("the switch screen", () => {
  it("needs integrations.manage, like the API", () => {
    expect(panel).toContain('permissions.includes("integrations.manage")');
  });

  it("builds the pasted line from where the page is open and the shop slug", () => {
    expect(panel).toContain(
      '<script src="${origin}/widget.js" data-shop="${slug}" defer></script>',
    );
  });
});

describe("strings", () => {
  it("every key the two screens use exists in English and Urdu", () => {
    for (const src of [chat, panel, read("app/dashboard/web-chat/page.tsx")]) {
      const keys = [
        ...src.matchAll(
          /(?<![\w.])t\(\s*(?:"((?:widget|webChat)\.[A-Za-z]+)"|(?:[a-z]+ === [^?]+\?\s*)"((?:widget|webChat)\.[A-Za-z]+)")/g,
        ),
      ].map((m) => m[1] ?? m[2] ?? "");
      const all = [...src.matchAll(/"((?:widget|webChat)\.[A-Za-z]+)"/g)].map(
        (m) => m[1] as string,
      );
      expect(all.length).toBeGreaterThan(0);
      for (const key of new Set([...keys, ...all].filter(Boolean))) {
        expect(typeof get(en, key), `en ${key}`).toBe("string");
        expect(typeof get(ur, key), `ur ${key}`).toBe("string");
      }
    }
  });

  it("the nav label and the new error code exist in both languages", () => {
    for (const lang of [en, ur]) {
      expect(typeof get(lang, "nav.web_chat")).toBe("string");
      expect(typeof get(lang, "errors.invalid_session")).toBe("string");
    }
  });
});
