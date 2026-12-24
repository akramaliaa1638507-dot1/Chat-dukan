import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Phase 169: text checks over the Telegram screens. They fail when the token stays in the screen state, is stored, is shown or logged; when a failure code the send job writes has
// no sentence; or when the menu, the page and the phone shell drift apart.
const root = resolve(fileURLToPath(new URL("../../", import.meta.url)));
const read = (p: string): string => readFileSync(resolve(root, p), "utf8");
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const panels = {
  web: strip(read("frontend/app/telegram-panel.tsx")),
  phone: strip(read("mobile/src/components/telegram-panel.tsx")),
};

describe("telegram screens (phase 169)", () => {
  it("the token is typed into a hidden field, cleared BEFORE the request is sent, and never stored, shown or logged", () => {
    for (const [name, src] of Object.entries(panels)) {
      expect(src, name).toMatch(/type="password"|secureTextEntry/);
      expect(src.indexOf('setToken("")'), name).toBeGreaterThan(-1);
      expect(src.indexOf('setToken("")'), name).toBeLessThan(src.indexOf("connect.mutateAsync"));
      expect(src, name).not.toMatch(/localStorage|sessionStorage|AsyncStorage|console\./);
      expect(src, name).not.toMatch(/(?<!=)\{token\}|(?<!=)\{value\}|errorMessage\(token/);
    }
  });
  it("both panels need integrations.manage, show the five states, ask before disconnecting and say Telegram gives no read receipts", () => {
    for (const [name, src] of Object.entries(panels)) {
      expect(src, name).toContain('"integrations.manage"');
      for (const k of [
        "telegram.notConfigured",
        "telegram.step1",
        "telegram.problemText",
        "telegram.noReceipts",
        "telegram.confirmDisconnect",
        "telegram.shareLink",
      ])
        expect(src, `${name} ${k}`).toContain(k);
      expect(src, name).toContain("setConfirming(true)");
    }
  });
  it("every failure code the send job writes has a sentence in the shared mapping", () => {
    const send = strip(read("backend/src/modules/telegram/send.ts"));
    const written = new Set([...send.matchAll(/fail\("([a-z_]+)"\)/g)].map((m) => m[1]!));
    for (const r of ["bot_blocked", "chat_not_found", "bad_token"]) written.add(r); // `out.reason` passes these through
    const mapping = read("shared/src/whatsapp/failure.ts");
    for (const code of written) expect(mapping, code).toContain(`"${code}"`);
    const en = read("shared/src/i18n/resources/en.ts");
    const ur = read("shared/src/i18n/resources/ur.ts");
    for (const code of written) {
      expect(en, `en ${code}`).toMatch(new RegExp(`\\n\\s+${code}: "`));
      expect(ur, `ur ${code}`).toMatch(new RegExp(`\\n\\s+${code}: "`));
    }
  });
  it("every error code the connect route can answer has a sentence in both languages", () => {
    const svc = strip(read("backend/src/modules/telegram/connection.ts"));
    const codes = new Set([...svc.matchAll(/new HttpError\(\d+, "([a-z_]+)"/g)].map((m) => m[1]!));
    for (const f of ["en.ts", "ur.ts"]) {
      const text = read(`shared/src/i18n/resources/${f}`);
      for (const c of codes) expect(text, `${f} ${c}`).toMatch(new RegExp(`\\n\\s+${c}: "`));
    }
  });
  it("the menu entry, the web page and the phone shell exist and agree", () => {
    expect(read("shared/src/navigation/nav.ts")).toContain(
      'key: "telegram", labelKey: "nav.telegram", path: `${DASHBOARD_ROOT}/telegram`, group: "main", permission: "integrations.manage"',
    );
    expect(read("frontend/app/dashboard/telegram/page.tsx")).toContain("<TelegramPanel />");
    expect(read("mobile/src/components/mobile-shell.tsx")).toContain('current === "telegram"');
  });
  it("conversations name the channel Telegram", () => {
    for (const f of ["en.ts", "ur.ts"])
      expect(read(`shared/src/i18n/resources/${f}`)).toMatch(
        /channel: \{ whatsapp: [^}]*telegram: /,
      );
  });
});
