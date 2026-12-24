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

  it("no file here calls the outside itself: sending goes through the Graph client, from send.ts only", () => {
    for (const f of own) {
      const text = read(`modules/whatsapp/${f}`);
      expect(text, f).not.toMatch(
        /\bfetch\(|graph\.facebook|axios|https?\.request|access_token|accessToken/i,
      );
      if (f !== "send.ts") expect(text, f).not.toMatch(/sendText/);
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

  it("sending (phase 22C): the API writes the event, the worker sends it, and both use the same event name", () => {
    expect(read("modules/conversations/service.ts")).toContain("eventType: WHATSAPP_SEND_EVENT");
    expect(read("worker.ts")).toContain("eventType: WHATSAPP_SEND_EVENT");
    expect(read("server.ts")).toContain("outbox: createOutbox(");
    expect(read("modules/whatsapp/events.ts")).toContain('"whatsapp.send"');
  });

  it("the sender checks the 24 hour window before any call, and a final answer is never retried", () => {
    const send = read("modules/whatsapp/send.ts");
    expect(send.indexOf("whatsAppWindow(")).toBeGreaterThan(-1);
    expect(send.indexOf("whatsAppWindow(")).toBeLessThan(send.indexOf("graph.sendText("));
    expect(send).toContain('err.kind === "rejected"');
    expect(send).toContain("RetryLaterError");
  });

  it("migration 21 lets the worker set the external id once, on an outgoing message, and nobody else", () => {
    const sql = readFileSync(
      new URL("../../supabase/migrations/20261118120000_whatsapp_send.sql", src),
      "utf8",
    );
    expect(sql).toContain("grant update (external_message_id) on public.messages to app_worker;");
    expect(sql).not.toMatch(/to app_api/);
    expect(sql).toContain(
      "old.direction <> 'out' or old.external_message_id is not null or new.external_message_id is null",
    );
  });
});
