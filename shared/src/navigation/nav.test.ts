import { describe, expect, it } from "vitest";
import { PERMISSIONS } from "../permissions.js";
import { en } from "../i18n/resources/en.js";
import { ur } from "../i18n/resources/ur.js";
import { DASHBOARD_ROOT, NAV_ITEMS, NAV_KEYS, activeNavKey, visibleNavItems } from "./nav.js";

const owner = [...PERMISSIONS];
const staff = ["shop.read", "orders.read"];

describe("navigation model", () => {
  it("every key has exactly one item, with a unique path under the dashboard root", () => {
    expect(NAV_ITEMS.map((i) => i.key).sort()).toEqual([...NAV_KEYS].sort());
    expect(new Set(NAV_ITEMS.map((i) => i.path)).size).toBe(NAV_ITEMS.length);
    for (const i of NAV_ITEMS)
      expect(i.path === DASHBOARD_ROOT || i.path.startsWith(`${DASHBOARD_ROOT}/`), i.key).toBe(
        true,
      );
  });
  it("permissions are real shop permissions and unbuilt places say which phase builds them", () => {
    for (const i of NAV_ITEMS) {
      if (i.permission)
        expect((PERMISSIONS as readonly string[]).includes(i.permission), i.key).toBe(true);
      expect(i.phase.length, i.key).toBeGreaterThan(0);
    }
  });
  it("every label exists in both languages", () => {
    const get = (obj: unknown, path: string) =>
      path
        .split(".")
        .reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);
    for (const i of NAV_ITEMS) {
      expect(typeof get(en, i.labelKey), `en ${i.labelKey}`).toBe("string");
      expect(typeof get(ur, i.labelKey), `ur ${i.labelKey}`).toBe("string");
    }
  });
  it("home and account are always reachable, also during setup", () => {
    for (const k of ["home", "account"] as const)
      expect(NAV_ITEMS.find((i) => i.key === k)?.duringSetup).toBe(true);
  });
});

describe("visibleNavItems", () => {
  it("an owner of a ready shop sees the built places in order", () => {
    expect(
      visibleNavItems({ permissions: owner, settingUp: false, hasShop: true, platform: "web" }).map(
        (i) => i.key,
      ),
    ).toEqual([
      "home",
      "conversations",
      "notifications",
      "assistant",
      "deliveries",
      "refund_advice",
      "refunds",
      "products",
      "inventory",
      "catalog",
      "web_chat",
      "whatsapp",
      "telegram",
      "customers",
      "settings",
      "instructions",
      "ai_limits",
      "privacy",
      "account",
    ]);
  });
  it("hides places that are not built yet, whatever the permissions", () => {
    const keys = visibleNavItems({
      permissions: owner,
      settingUp: false,
      hasShop: true,
      platform: "web",
    }).map((i) => i.key);
    for (const k of ["orders", "payments", "team"]) expect(keys).not.toContain(k);
  });
  it("a member without settings.write or privacy.manage sees neither", () => {
    expect(
      visibleNavItems({ permissions: staff, settingUp: false, hasShop: true, platform: "web" }).map(
        (i) => i.key,
      ),
    ).toEqual(["home", "account"]);
  });
  it("mobile has the inbox and customers (19C) but no privacy or catalog link screen yet", () => {
    expect(
      visibleNavItems({
        permissions: owner,
        settingUp: false,
        hasShop: true,
        platform: "mobile",
      }).map((i) => i.key),
    ).toEqual([
      "home",
      "conversations",
      "notifications",
      "assistant",
      "deliveries",
      "refund_advice",
      "refunds",
      "products",
      "inventory",
      "whatsapp",
      "telegram",
      "customers",
      "settings",
      "instructions",
      "ai_limits",
      "account",
    ]);
  });
  it("without a shop only home and account are shown", () => {
    expect(
      visibleNavItems({
        permissions: owner,
        settingUp: false,
        hasShop: false,
        platform: "web",
      }).map((i) => i.key),
    ).toEqual(["home", "account"]);
  });
  it("while the shop is being set up only home and account are shown", () => {
    expect(
      visibleNavItems({ permissions: owner, settingUp: true, hasShop: true, platform: "web" }).map(
        (i) => i.key,
      ),
    ).toEqual(["home", "account"]);
  });
});

describe("activeNavKey", () => {
  it("finds the longest matching place", () => {
    expect(activeNavKey("/dashboard")).toBe("home");
    expect(activeNavKey("/dashboard/")).toBe("home");
    expect(activeNavKey("/dashboard/settings")).toBe("settings");
    expect(activeNavKey("/dashboard/settings/extra")).toBe("settings");
    expect(activeNavKey("/dashboard/privacy")).toBe("privacy");
    expect(activeNavKey("/dashboard/catalog")).toBe("catalog");
  });
  it("returns null outside the dashboard and for look-alike paths", () => {
    expect(activeNavKey("/")).toBeNull();
    expect(activeNavKey("/auth/callback")).toBeNull();
    expect(activeNavKey("/dashboardx")).toBeNull();
    expect(activeNavKey("/dashboard/settingsx")).toBe("home");
  });
});
