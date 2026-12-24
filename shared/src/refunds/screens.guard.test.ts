import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { en } from "../i18n/resources/en.js";
import { ur } from "../i18n/resources/ur.js";
import { REFUND_REASONS, REFUND_REQUESTERS, REFUND_STATUSES } from "./states.js";
import { REFUND_FILTERS } from "./view.js";
import { flat } from "../flat-source.js";

// Phases 128 and 129: text checks over the Refunds screen on the web and on the phone. They fail when a button exists without the state machine and the permission, a move goes without the version of the card, a body names a
// status, the panel talks to the network itself, a translation key is missing (in either language), or the screen is not reachable.
const read = (p: string): string => readFileSync(new URL(p, import.meta.url), "utf8");
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const get = (obj: unknown, path: string) =>
  path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);
const panelWeb = strip(read("../../../frontend/app/refunds-panel.tsx"));
const panelPhone = strip(read("../../../mobile/src/components/refunds-panel.tsx"));

describe.each([
  ["web", panelWeb],
  ["phone", panelPhone],
])("refunds screen (%s)", (_p, panel) => {
  it("talks to the server only through the shared hooks, never to the network or the disk", () => {
    expect(panel).not.toMatch(/\bfetch\(|client\.(get|post|put)|axios|localStorage|sessionStorage/);
  });
  it("is RTL safe: no left or right classes", () => {
    expect(panel).not.toMatch(
      /\b(ml|mr|pl|pr|left|right)-\d|text-left|text-right|float-(left|right)/,
    );
  });
  it("every translation key it uses exists in English and in Urdu", () => {
    const keys = new Set<string>(["refunds.noteManual", "refunds.noteGateway"]);
    for (const m of panel.matchAll(/\bt\("([a-zA-Z_.]+)"/g)) keys.add(m[1] as string);
    const groups: Record<string, readonly string[]> = {
      "refunds.filter": REFUND_FILTERS,
      "refunds.empty": REFUND_FILTERS,
      "refunds.status": REFUND_STATUSES,
      "refunds.by": REFUND_REQUESTERS,
      "refunds.did": ["approve", "reject", "complete", "fail"],
      refunds: ["approve", "reject", "complete", "fail"],
      "recommendations.reasons": REFUND_REASONS,
    };
    for (const m of panel.matchAll(/\bt\(`([a-zA-Z_.]+)\.\$\{/g)) {
      const prefix = m[1] as string;
      expect(
        groups[prefix],
        `a templated key group the guard does not know: ${prefix}`,
      ).toBeDefined();
      for (const k of groups[prefix] ?? []) keys.add(`${prefix}.${k}`);
    }
    expect(keys.size).toBeGreaterThan(15);
    for (const k of keys) {
      expect(typeof get(en, k), `en ${k}`).toBe("string");
      expect(typeof get(ur, k), `ur ${k}`).toBe("string");
    }
  });
  it("the buttons come from the shared state machine rule and every move carries the version of the card", () => {
    expect(panel).toContain("refundActions(refund, shop.permissions)");
    expect(panel).toContain("const v = refund.version;");
    expect((panel.match(/expectedVersion: v/g) ?? []).length).toBe(4);
    expect(panel).not.toMatch(/status === "requested"\s*&&\s*shop\.permissions/);
  });
  it("seeing refunds needs payments.read", () => {
    expect(panel).toContain('activeShop.permissions.includes("payments.read")');
  });
  it("a reason is checked before reject or fail is sent, and recording the money sends no reason", () => {
    expect(panel).toContain("checkReason(reason)");
    expect(panel).toContain("actionNeedsReason(a)");
    const complete = panel.slice(
      panel.indexOf("complete.mutate("),
      panel.indexOf("complete.mutate(") + 90,
    );
    expect(complete).not.toMatch(/reason/);
  });
  it("the screen is reachable: a page, a menu entry, and it uses the error texts it can meet", () => {
    expect(
      existsSync(new URL("../../../frontend/app/dashboard/refunds/page.tsx", import.meta.url)),
    ).toBe(true);
    expect(read("../../../frontend/app/dashboard/refunds/page.tsx")).toContain("<RefundsPanel />");
    expect(read("../navigation/nav.ts")).toContain("path: `${DASHBOARD_ROOT}/refunds`");
    expect(flat(read("../../../mobile/src/components/mobile-shell.tsx"))).toContain(
      flat('current === "refunds") content = <RefundsPanel />'),
    );
    expect(flat(read("../navigation/nav.ts"))).toMatch(
      /key:"refunds",(?:(?!key:").)*platforms:\["web","mobile"\]/,
    );
    for (const code of [
      "forbidden",
      "version_conflict",
      "invalid_transition",
      "reason_required",
      "refund_not_found",
      "refund_frozen",
      "validation_error",
      "payment_locked",
      "exceeds_payment",
      "payment_not_paid",
    ]) {
      expect(typeof get(en, `errors.${code}`), `en ${code}`).toBe("string");
      expect(typeof get(ur, `errors.${code}`), `ur ${code}`).toBe("string");
    }
  });
});
