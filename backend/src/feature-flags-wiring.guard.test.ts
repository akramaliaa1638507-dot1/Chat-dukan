import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 147: text checks that the feature flags are wired where the owner expects. They fail when the country gate stops asking the flags, when the AI gateway
// stops asking them before the kill switches, or when the server or the worker stops creating the flags service.
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

describe("feature flags wiring (phase 147)", () => {
  it("shop creation and the country list use the flag-aware gate, not the setting alone", () => {
    const shops = read("./routes/shops.ts");
    expect(shops).toContain("await isCountryEnabledNow(config, body.business_country, flags)");
    expect(shops).not.toMatch(/[^w]isCountryEnabled\(/);
    expect(read("./countries.ts")).toContain("isCountryEnabledNow(config, c.code, flags)");
    expect(read("./app.ts")).toContain("configRouter(config, deps.featureFlags)");
    expect(read("./app.ts")).toContain("shopsRouter(store, config, limits, deps.featureFlags)");
  });
  it("the server and the worker create the flags service from their own transaction runner", () => {
    expect(read("./server.ts")).toContain(
      "const featureFlags = createFeatureFlagsService({ tx });",
    );
    expect(read("./server.ts")).toContain("flags: featureFlags");
    expect(read("./worker.ts")).toContain("flags: createFeatureFlagsService({ tx })");
  });
  it("the gateway asks the two AI flags before the kill switch query", () => {
    const s = read("./modules/ai/gateway/sql-ports.ts");
    expect(s).toContain('"ai.company_assistant.enabled"');
    expect(s).toContain('"ai.merchant_assistant.enabled"');
    expect(s.indexOf("blockedByFlag(deps.flags, ctx)")).toBeGreaterThan(-1);
    expect(s.indexOf("blockedByFlag(deps.flags, ctx)")).toBeLessThan(
      s.indexOf("isAiBlocked(q, deps.disabledScopes"),
    );
  });
});
