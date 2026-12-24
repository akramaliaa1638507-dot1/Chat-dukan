import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { flat } from "../flat-source.js";

// Phase 149: text checks over the web admin screen of the feature flags (frontend/app/admin-flags-panel.tsx and frontend/app/admin/). They fail when the screen stores something on the device,
// shows server text as HTML, lets a change go without a reason, draws change buttons without the role check, or when /admin loses the sign-in and second-factor gate.
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const panel = read("../../../frontend/app/admin-flags-panel.tsx");
const layout = read("../../../frontend/app/admin/layout.tsx");

describe("admin flags screen (phase 149)", () => {
  it("/admin sits behind the sign-in and the access gate, like /dashboard", () => {
    expect(layout).toContain("<AccessGate>");
    expect(layout).toContain('status === "signedOut"');
    expect(read("../../../frontend/app/admin/flags/page.tsx")).toContain("<AdminFlagsPanel />");
  });
  it("it talks to the server only through the shared hooks and keeps nothing on the device", () => {
    expect(panel).toContain('from "@chatdukan/shared/hooks"');
    expect(panel).not.toMatch(/\bfetch\(|localStorage|sessionStorage|indexedDB|document\.cookie/);
    expect(panel).not.toContain("dangerouslySetInnerHTML");
  });
  it("a change is sent only after a written reason, and the reason is checked before the call", () => {
    const confirm = panel.slice(panel.indexOf("const confirm = () => {"), panel.indexOf("const unknownRows"));
    expect(confirm.indexOf("reasonNeeded")).toBeGreaterThan(-1);
    expect(confirm.indexOf("reasonNeeded")).toBeLessThan(confirm.indexOf("setFlag.mutate"));
    expect(confirm.indexOf("reasonTooLong")).toBeLessThan(confirm.indexOf("clearFlag.mutate"));
    expect(panel.match(/setFlag\.mutate\(|clearFlag\.mutate\(/g)?.length).toBe(2);
  });
  it("the roles are the ones of the database, and every change control is drawn only with canChange", () => {
    expect(panel).toContain('const READ_ROLES = ["support", "engineer", "super_admin"];');
    expect(panel).toContain('const CHANGE_ROLES = ["engineer", "super_admin"];');
    expect(panel.match(/\{canChange &&/g)?.length).toBeGreaterThanOrEqual(3);
    expect(panel).toContain("canChange ? (");
  });
  it("the screen has an English and an Urdu text for every key it uses", () => {
    const used = [...panel.matchAll(/t\("adminFlags\.([A-Za-z]+)"/g)].map((m) => m[1] as string);
    const en = read("../i18n/resources/en.ts");
    const ur = read("../i18n/resources/ur.ts");
    expect(used.length).toBeGreaterThan(20);
    for (const k of new Set(used)) {
      expect(en, k).toMatch(new RegExp(`\\n    ${k}:\\s*"`));
      expect(ur, k).toMatch(new RegExp(`\\n    ${k}:\\s*"`));
    }
  });
});
