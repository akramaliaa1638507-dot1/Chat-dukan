import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { en } from "../i18n/resources/en.js";
import { ur } from "../i18n/resources/ur.js";
import { DELIVERY_FAILURE_REASONS, DELIVERY_STATUSES } from "./states.js";

// Phase 120: text checks over the two delivery screens. They fail when a screen offers a move of its own instead of the rules, names a status in a request, talks to
// the network itself, uses a translation key that does not exist (in either language), or is not reachable from the menu.
const web = readFileSync(
  new URL("../../../frontend/app/deliveries-panel.tsx", import.meta.url),
  "utf8",
);
const phone = readFileSync(
  new URL("../../../mobile/src/components/deliveries-panel.tsx", import.meta.url),
  "utf8",
);
const shell = readFileSync(
  new URL("../../../mobile/src/components/mobile-shell.tsx", import.meta.url),
  "utf8",
);
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const get = (obj: unknown, path: string) =>
  path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);

describe.each([
  ["web", strip(web)],
  ["phone", strip(phone)],
])("delivery screen: %s", (_name, src) => {
  it("the buttons come from the rules, never from a list of its own", () => {
    expect(src).toContain("deliveryActions(d, { isMerchant, userId })");
    expect(src).not.toMatch(/status === "(requested|assigned|picked_up|in_transit)"/);
  });
  it("talks to the server only through the shared hooks, and no request names a status, a currency or a shop of the caller", () => {
    expect(src).not.toMatch(/\bfetch\(|client\.(get|post)|axios|localStorage|AsyncStorage/);
    // Money is DRAWN with a currency (formatMoney); a request body never names one.
    expect(src).not.toMatch(
      /\b(status|cod_amount_minor|requested_by|shop_id)\s*:|body: \{[^}]*\bcurrency\b/,
    );
  });
  it("every move carries the version of the delivery it was drawn from", () => {
    expect((src.match(/expected_version: v/g) ?? []).length).toBeGreaterThanOrEqual(5);
  });
  it("opening a delivery uses one key made when the form opens", () => {
    expect(src).toContain("useState(() => newIdempotencyKey())");
    expect(src).toContain("idempotency_key: key");
  });
  it("a rider's list is the server's (no filter by person on the screen) and the merchant's history is read only for a merchant", () => {
    expect(src).toContain("useDeliveryHistory(shop.id, id, isMerchant)");
    expect(src).not.toMatch(/assignee_user_id\s*===\s*user/);
  });
  it("every translation key it uses exists in English and in Urdu", () => {
    const keys = new Set<string>();
    for (const m of src.matchAll(/\bt\("([a-zA-Z_.]+)"/g)) keys.add(m[1] as string);
    for (const m of src.matchAll(/\bt\(`([a-zA-Z_.]+)\.\$\{/g)) {
      const prefix = m[1] as string;
      const set =
        prefix === "deliveries.status"
          ? DELIVERY_STATUSES
          : prefix === "deliveries.reasons"
            ? DELIVERY_FAILURE_REASONS
            : prefix === "deliveries.methodName"
              ? ["own_rider", "courier"]
              : prefix === "deliveries.action"
                ? [
                    "assign",
                    "pickUp",
                    "startTransit",
                    "recordCash",
                    "deliver",
                    "fail",
                    "returnBack",
                    "cancel",
                    "settle",
                  ]
                : prefix === "deliveries.by"
                  ? ["user", "system"]
                  : null;
      expect(set, `a templated key group the guard does not know: ${prefix}`).not.toBe(null);
      for (const k of set ?? []) keys.add(`${prefix}.${k}`);
    }
    expect(keys.size).toBeGreaterThan(25);
    for (const k of keys) {
      expect(typeof get(en, k), `en ${k}`).toBe("string");
      expect(typeof get(ur, k), `ur ${k}`).toBe("string");
    }
  });
});

describe("delivery screens: reach and words", () => {
  it("the page exists and the phone shell shows the screen", () => {
    expect(
      existsSync(new URL("../../../frontend/app/dashboard/deliveries/page.tsx", import.meta.url)),
    ).toBe(true);
    expect(shell).toContain('current === "deliveries"');
    expect(shell).toContain("<DeliveriesPanel />");
  });
  it("English and Urdu have the same error codes the screens can meet, and each interpolation has the same placeholder", () => {
    for (const code of [
      "delivery_not_found",
      "delivery_active_exists",
      "cash_rule",
      "cash_not_recordable",
      "cash_already_recorded",
      "no_cod_due",
      "guard_failed",
      "invalid_transition",
      "version_conflict",
      "assignee_not_rider",
      "order_not_ready",
      "bad_amount",
    ]) {
      expect(typeof get(en, `errors.${code}`), `en ${code}`).toBe("string");
      expect(typeof get(ur, `errors.${code}`), `ur ${code}`).toBe("string");
    }
    for (const k of ["deliveries.cashShort", "deliveries.cashOver"]) {
      expect(get(en, k)).toContain("{{amount}}");
      expect(get(ur, k)).toContain("{{amount}}");
    }
  });
});
