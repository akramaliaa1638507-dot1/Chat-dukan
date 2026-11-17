import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Plain text checks over the files of phase 22A (receive side). They fail when somebody weakens the rules without saying so. */
const src = new URL("../../", import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, src), "utf8");
const own = readdirSync(new URL("modules/whatsapp/", src)).filter(
  (f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && f !== "fixtures.ts",
);

describe("whatsapp receive side (phase 22A)", () => {
  it("the API registers the provider and the worker registers the handler under the same key", () => {
    expect(read("server.ts")).toContain("webhookProviders.register(createWhatsAppProvider(");
    expect(read("worker.ts")).toContain("providerKey: WHATSAPP_PROVIDER_KEY");
  });

  it("the global registries stay empty (a deployment registers what it needs at start)", () => {
    expect(read("webhooks/registry.ts")).not.toMatch(/whatsapp/i);
    expect(read("jobs/registry.ts")).not.toMatch(/whatsapp/i);
  });

  it("nothing is sent and no outside call is made in this phase", () => {
    for (const f of own) {
      const text = read(`modules/whatsapp/${f}`);
      expect(text, f).not.toMatch(
        /\bfetch\(|graph\.facebook|axios|https?\.request|access_token|accessToken/i,
      );
    }
  });

  it("the signature scheme is the signed body only, sha256, and never sha1", () => {
    const p = read("modules/whatsapp/provider.ts");
    expect(p).toContain('signatureHeader: "x-hub-signature-256"');
    expect(p).toContain('algorithm: "sha256"');
    expect(p).not.toMatch(/sha1/);
    expect(p).toContain("timingSafeEqual");
  });

  it("the handler goes through the one inbound door and never writes messages itself", () => {
    const h = read("modules/whatsapp/handler.ts");
    expect(h).toContain("recordInbound(");
    expect(h).not.toMatch(/insert into|update public\./i);
  });

  it("the new variables are documented and never given a default value", () => {
    const env = read("../.env.example");
    expect(env).toMatch(/^WHATSAPP_VERIFY_TOKEN=$/m);
    expect(env).toMatch(/^WEBHOOK_SECRET_WHATSAPP=$/m);
  });
});
