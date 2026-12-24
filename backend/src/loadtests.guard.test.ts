import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Phase 150: text checks over the k6 scripts (loadtests/). k6 cannot run in CI, so these fail only when a script drifts from the webhook door it is meant to load:
// a changed path or signature header, a secret written into a script, or a missing threshold or verify file.
const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const lib = read("loadtests/lib/whatsapp.js");
const burst = read("loadtests/webhook-burst.js");
const noisy = read("loadtests/noisy-neighbours.js");

describe("load tests (phase 150)", () => {
  it("sign and send the way the WhatsApp provider reads: path, header, prefix, HMAC-SHA256 hex of the exact body", () => {
    const provider = read("backend/src/modules/whatsapp/provider.ts");
    expect(provider).toContain('signatureHeader: "x-hub-signature-256"');
    expect(provider).toContain('prefix: "sha256="');
    expect(lib).toContain('"x-hub-signature-256": signature');
    expect(lib).toContain('"sha256=" + crypto.hmac("sha256", secret, body, "hex")');
    expect(lib).toContain("/webhooks/whatsapp");
    expect(read("backend/src/app.ts")).toContain('app.use("/webhooks"');
  });
  it("the scripts read the secret and the address from the settings and never hold one", () => {
    for (const s of [burst, noisy, lib]) expect(s).not.toMatch(/SECRET\s*=\s*["'`]/);
    expect(burst).toContain('const BASE_URL = env("BASE_URL");');
    expect(noisy).toContain('const BASE_URL = env("BASE_URL");');
    expect(burst).toContain('env("WEBHOOK_SECRET")');
    expect(noisy).toContain('env("WEBHOOK_SECRET")');
    expect(read("loadtests/lib/env.js")).toContain("RUN_ID must be 4 to 20 letters or digits");
  });
  it("the thresholds of docs/03 are in the scripts: answers within 1 second, every call 200, nothing dropped", () => {
    for (const s of [burst, noisy]) {
      expect(s).toContain('checks: ["rate==1"]');
      expect(s).toContain('dropped_iterations: ["count==0"]');
      expect(s).toContain("p(95)<1000");
    }
    expect(burst).toContain('const RATE = envNumber("RATE", 50);');
    expect(burst).toContain('env("DURATION", "10m")');
    expect(noisy).toContain("http_req_duration{scenario:quiet}");
  });
  it("every script has its verify file, and the verify files look for exactly the message ids the scripts send", () => {
    expect(existsSync(new URL("../../loadtests/verify/webhook-burst.sql", import.meta.url))).toBe(
      true,
    );
    expect(
      existsSync(new URL("../../loadtests/verify/noisy-neighbours.sql", import.meta.url)),
    ).toBe(true);
    expect(burst).toContain("`wamid.LT${RUN}-burst-${n}`");
    expect(read("loadtests/verify/webhook-burst.sql")).toContain("'-burst-%'");
    expect(noisy).toContain("`wamid.LT${RUN}-${kind}-${shopIndex}-${i}`");
    expect(read("loadtests/verify/noisy-neighbours.sql")).toContain("'-noisy-%'");
  });
  it("results files and the real shop list stay out of git", () => {
    const ignore = read(".gitignore");
    expect(ignore).toContain("loadtests-results-*.json");
    expect(ignore).toContain("loadtests/data/shops.json");
  });
});
