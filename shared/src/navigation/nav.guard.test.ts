import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DASHBOARD_ROOT, NAV_ITEMS } from "./nav.js";

// The menu must never point at a screen that does not exist. A phase that flips `available` to true must also add the
// web page and the mobile case, and this test fails until it does.
const appDir = new URL("../../../frontend/app/", import.meta.url);
const mobileShell = readFileSync(
  new URL("../../../mobile/src/components/mobile-shell.tsx", import.meta.url),
  "utf8",
);

describe("every available menu entry has its screen", () => {
  for (const item of NAV_ITEMS.filter((i) => i.available)) {
    if (item.platforms.includes("web")) {
      it(`web: ${item.path}`, () => {
        const rel = item.path.slice(1); // "dashboard/settings"
        expect(existsSync(new URL(`${rel}/page.tsx`, appDir)), `${rel}/page.tsx`).toBe(true);
      });
    }
    if (item.platforms.includes("mobile") && item.key !== "home") {
      it(`mobile: ${item.key}`, () => {
        expect(mobileShell, item.key).toContain(`"${item.key}"`);
      });
    }
  }

  it("the dashboard layout and shell exist", () => {
    expect(existsSync(new URL("dashboard/layout.tsx", appDir))).toBe(true);
    expect(existsSync(new URL("app-shell.tsx", appDir))).toBe(true);
    expect(DASHBOARD_ROOT).toBe("/dashboard");
  });

  it("no page exists for a place that is not available yet", () => {
    for (const item of NAV_ITEMS.filter((i) => !i.available)) {
      expect(existsSync(new URL(`${item.path.slice(1)}/page.tsx`, appDir)), item.path).toBe(false);
    }
  });
});
