import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Phase 156: text checks over docs/11-pakistan-launch-checklist.md. The list is prose and every box must stay empty until a person ticks it, so these keep it honest: no box is pre-ticked,
// the files and settings it names exist, and the PKR 5,000 assumption it points at is still the one in the Pakistan pack.
const root = resolve(fileURLToPath(new URL("../../", import.meta.url)));
const read = (p: string) => readFileSync(resolve(root, p), "utf8");
const doc = read("docs/11-pakistan-launch-checklist.md");

describe("Pakistan launch checklist (phase 156)", () => {
  it("has its eight groups and no box is ticked", () => {
    for (const h of [
      "## A. The real run",
      "## B. Production settings",
      "## C. Company, legal, tax",
      "## D. WhatsApp and Meta",
      "## E. Money",
      "## F. People and support",
      "## G. Soft launch plan",
      "## H. Open owner decisions",
    ])
      expect(doc, h).toContain(h);
    const boxes = doc.split("\n").filter((l) => /^- \[[ xX]\] /.test(l));
    expect(boxes.length).toBeGreaterThan(50);
    for (const b of boxes) expect(b.startsWith("- [ ] "), b.slice(0, 40)).toBe(true);
    expect(doc).toContain("Every box is empty.");
  });
  it("every file it cites exists", () => {
    const cited = [
      ...doc.matchAll(/`((?:backend|shared|supabase|scripts|docs|loadtests)\/[A-Za-z0-9_./-]+)`/g),
    ].map((m) => m[1] as string);
    expect(cited.length).toBeGreaterThan(10);
    for (const p of cited) expect(existsSync(resolve(root, p)), p).toBe(true);
  });
  it("the settings it tells the owner to check exist in the config, and production refuses the two it names", () => {
    const config = read("backend/src/config.ts");
    for (const s of [
      "DATABASE_URL",
      "WORKER_DATABASE_URL",
      "SUPABASE_URL",
      "SECRETS_KEYS",
      "SECRETS_ACTIVE_KEY",
      "WHATSAPP_VERIFY_TOKEN",
      "WEB_ORIGIN",
      "TRUST_PROXY_HOPS",
      "RATE_LIMIT_ENABLED",
      "AI_PROVIDER_BASE_URL_OVERRIDE",
      "AI_DISABLED_SCOPES",
      "ENABLED_COUNTRIES",
      "META_APP_ID",
      "META_EMBEDDED_SIGNUP_CONFIG_ID",
      "META_GRAPH_VERSION",
    ]) {
      expect(doc, s).toContain(`\`${s}\``);
      expect(config, s).toContain(s);
    }
    expect(config).toContain("RATE_LIMIT_ENABLED cannot be false in production");
    expect(config).toContain("AI_PROVIDER_BASE_URL_OVERRIDE cannot be set in production");
    expect(read("backend/src/server.ts")).toContain("WEBHOOK_SECRET_WHATSAPP");
    expect(doc).toContain("`WEBHOOK_SECRET_WHATSAPP`");
  });
  it("the PKR 5,000 assumption is still the one in the Pakistan pack", () => {
    const pk = read("shared/src/registry/packs/pk.ts");
    expect(pk).toContain("autoOrderValueLimitMinor: 500_000");
    expect(pk).toContain("ASSUMPTION (not owner-confirmed)");
    expect(doc).toContain("PKR 5,000");
  });
  it("it makes no legal or tax claim: those are questions", () => {
    for (const q of ["Ask a lawyer", "Ask an accountant", "do not rely on this document"])
      expect(doc, q).toContain(q);
  });
});
