import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Phase 164: text checks over the account deletion screens (web and phone). They fail when the waiting screen is no longer the only thing a waiting person
// sees, when a screen stops using the shared rules, when the start does not first verify a fresh two-step code, or when the public page needs a script or a sign-in.
const root = resolve(fileURLToPath(new URL("../../", import.meta.url)));
const read = (p: string): string => readFileSync(resolve(root, p), "utf8");
const webPanel = read("frontend/app/account-deletion-panel.tsx");
const mobPanel = read("mobile/src/components/account-deletion-panel.tsx");

describe("account deletion screens", () => {
  it("both apps put the waiting screen inside the access gate, so it covers every screen after sign-in", () => {
    expect(read("frontend/app/access-gate.tsx")).toContain(
      "return <DeletionGate>{children}</DeletionGate>;",
    );
    expect(read("mobile/src/components/access-gate.tsx")).toContain(
      "return <DeletionGate>{children}</DeletionGate>;",
    );
  });
  it("the waiting screen offers keep my account and sign out and nothing else to press", () => {
    for (const f of ["frontend/app/deletion-gate.tsx", "mobile/src/components/deletion-gate.tsx"]) {
      const src = read(f);
      expect(src, f).toContain("useCancelAccountDeletion");
      expect(src, f).toContain("signOut()");
      expect(src, f).toContain("daysLeft(pending.due_at");
      expect((src.match(/onClick=|onPress=/g) ?? []).length, f).toBe(2);
    }
  });
  it("the panels are mounted on the account page and the account tab", () => {
    expect(read("frontend/app/dashboard/account/page.tsx")).toContain("<AccountDeletionPanel />");
    expect(read("mobile/src/components/mobile-shell.tsx")).toContain("<AccountDeletionPanel />");
  });
  it("both panels use the shared rules and verify a fresh two-step code BEFORE the request", () => {
    for (const [name, src] of [
      ["web", webPanel],
      ["phone", mobPanel],
    ] as const) {
      expect(src, name).toContain("buildChoices(");
      expect(src, name).toContain("buildRequest(");
      expect(src, name).toContain("normalizeTotpCode(code)");
      expect(src.indexOf("challenge.mutateAsync"), name).toBeGreaterThan(-1);
      expect(src.indexOf("challenge.mutateAsync"), name).toBeLessThan(
        src.indexOf("request.mutateAsync"),
      );
      expect(src, name).not.toMatch(/localStorage|sessionStorage|AsyncStorage/);
    }
  });
  it("the panels ask the server for the shops only after the person opens the flow, and show nothing while a request waits", () => {
    for (const [name, src] of [
      ["web", webPanel],
      ["phone", mobPanel],
    ] as const) {
      expect(src, name).toContain('useAccountDeletionShops(step !== "closed")');
      expect(src, name).toContain("if (current.data?.request) return null;");
    }
  });
  it("the public page is a plain server component: no script, no sign-in, no data, English and Urdu", () => {
    const page = read("frontend/app/delete-account/page.tsx");
    expect(page).not.toContain('"use client"');
    expect(page).not.toMatch(/useAuth|fetch\(|useQuery|supabase/i);
    expect(page).toContain('lang="ur"');
    expect(page).toContain("14 days");
    expect(page).toContain("7 years");
  });
  it("the store check S6 looks at the deletion panel on the phone", () => {
    expect(read("scripts/store/preflight.mjs")).toContain('"account-deletion-panel.tsx"');
  });
});
