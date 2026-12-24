import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Phase 165: text checks over the Telegram module. It is pure on purpose (no network, no database, no secrets read from the environment): a later phase wires it.
// They fail when a file starts to send a request, read the environment, log, or hold a bot token in a message.
const dir = resolve(fileURLToPath(new URL("./modules/telegram/", import.meta.url)));
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
const src = (f: string) => strip(readFileSync(resolve(dir, f), "utf8"));

const PURE = ["api.ts", "payload.ts", "provider.ts", "secret.ts"];

describe("telegram module (phases 165 and 166)", () => {
  it("has the five parts and an index", () => {
    expect(files.sort()).toEqual([
      "api.ts",
      "client.ts",
      "connection-repo.ts",
      "connection.ts",
      "credentials.ts",
      "events.ts",
      "handler.ts",
      "index.ts",
      "payload.ts",
      "provider.ts",
      "secret.ts",
      "send.ts",
    ]);
  });
  it("the five pure parts send nothing, read no environment, write no log and use no database", () => {
    for (const f of PURE) {
      const s = src(f);
      expect(s, f).not.toMatch(
        /\bfetch\(|\bhttps?\.request|\baxios\b|process\.env|console\.|logger|\.query\(|inJobTx|inShopTx|db\/pool/,
      );
    }
  });
  it("the only place that names api.telegram.org is api.ts, and an error never includes the token", () => {
    for (const f of files.filter((x) => x !== "api.ts"))
      expect(src(f), f).not.toContain("api.telegram.org");
    for (const f of ["credentials.ts", "handler.ts"])
      expect(src(f), f).not.toMatch(/\bfetch\(|process\.env|console\./);
    const api = src("api.ts");
    expect(api).not.toMatch(/new Error\([^)]*\$\{[^}]*token/i);
    expect(api).not.toMatch(/throw new Error\(`/);
  });
  it("compares the secret in constant time and never with ===", () => {
    const s = src("secret.ts");
    expect(s).toContain("timingSafeEqual");
    expect(s).not.toMatch(/(?:header|given)\s*===\s*(?:s|secret)\b|\bsecret\s*===/);
  });
  it("the provider is per account and uses the custom scheme", () => {
    const p = src("provider.ts");
    expect(p).toContain('secretScope: "account"');
    expect(p).toContain('kind: "custom"');
  });
  it("phase 167: only server.ts registers the provider (app.ts wires the route only)", () => {
    expect(readFileSync(resolve(dir, "../../server.ts"), "utf8")).toContain(
      "webhookProviders.register(createTelegramProvider());",
    );
    expect(readFileSync(resolve(dir, "../../webhooks/registry.ts"), "utf8")).not.toMatch(
      /telegram/i,
    );
    expect(readFileSync(resolve(dir, "../../app.ts"), "utf8")).not.toContain(
      "createTelegramProvider",
    );
  });
  it("phase 166: the worker registers the handler; the handler passes no phone number and never logs the text", () => {
    expect(readFileSync(resolve(dir, "../../worker.ts"), "utf8")).toContain(
      "providerKey: TELEGRAM_PROVIDER_KEY, handler: createTelegramHandler({ inbound })",
    );
    const h = src("handler.ts");
    expect(h).not.toMatch(/phone:/);
    expect(h).not.toMatch(/logger\.\w+\([^)]*\b(text|m\.text|payload)\b/);
  });
  it("phase 166: credentials are read only with the system actor and a failure gives no secret", () => {
    const c = src("credentials.ts");
    expect(c).toContain('{ type: "system" }');
    expect(c).toContain("catch {\n        return [];");
  });
  it("phase 168: all three places that write a reply enqueue the Telegram send for a Telegram conversation, with the message id only", () => {
    for (const f of [
      "modules/conversations/service.ts",
      "modules/ai/pipeline/handler.ts",
      "modules/ai/runtime/customer-finish.ts",
    ]) {
      const t = readFileSync(resolve(dir, "../../", f), "utf8");
      expect(t, f).toContain('conv.channel_key === "telegram"');
      expect(t, f).toMatch(
        /eventType: TELEGRAM_SEND_EVENT, idempotencyKey: `telegram\.send:\$\{(message|stored)\.id\}`.*payload: \{ messageId: (message|stored)\.id \}/,
      );
    }
  });
  it("phase 168: the worker registers the send handler only with the credential key, with retries", () => {
    const w = readFileSync(resolve(dir, "../../worker.ts"), "utf8");
    expect(w).toMatch(
      /\.\.\.\(keyRing\s*\?\s*\[\{ eventType: TELEGRAM_SEND_EVENT, retry: \{ maxAttempts: 5/,
    );
    expect(w).toContain(
      "createTelegramSendHandler({ repo: pgSendRepo, client: createTelegramClient(), credentials: pgCredentialStore(tx, keyRing) })",
    );
  });
  it("phase 168: the send handler never logs or stores the token or the text", () => {
    const h = src("send.ts");
    expect(h).not.toMatch(/logger\.\w+\([^)]*(botToken|creds\b|job\.text)/);
    expect(h).not.toMatch(/markFailed\([^)]*(botToken|creds)/);
    expect(h).toContain("1100");
  });
});
