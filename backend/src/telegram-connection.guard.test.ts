import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Phase 167: text checks over the Telegram connection route and its wiring. They fail when a route reads a shop from the request, loses the permission or a rate limit,
// returns a token, or when the provider or the secret lookup is not wired.
const root = resolve(fileURLToPath(new URL("./", import.meta.url)));
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const read = (p: string): string => strip(readFileSync(resolve(root, p), "utf8"));
const route = read("routes/telegram-connection.ts");
const service = read("modules/telegram/connection.ts");
const registry = readFileSync(resolve(root, "isolation/registry.ts"), "utf8");

describe("telegram connection route (phase 167)", () => {
  it("three routes, every one behind integrations.manage and both rate limits, shop from the membership only", () => {
    expect((route.match(/router\.(get|post)\(/g) ?? []).length).toBe(3);
    expect(route).toContain('requireShop(identity, "integrations.manage")');
    expect(route).toContain("limits.shop, limits.settings");
    expect((route.match(/\.\.\.guard/g) ?? []).length).toBe(3);
    expect(route).toContain("getShop(req).id");
    expect(route).not.toMatch(/req\.params|req\.query|body\.shop|shopId\b.*req\.body/);
  });
  it("the isolation registry lists the three routes with the permission", () => {
    const rows = [
      ...registry.matchAll(
        /file: "telegram-connection\.ts", method: "(GET|POST)", path: "([^"]+)", mount: "\/v1\/shops\/:shopId\/telegram", scope: "shop", permission: "integrations\.manage"/g,
      ),
    ].map((m) => `${m[1]} ${m[2]}`);
    expect(rows.sort()).toEqual(["GET /", "POST /connect", "POST /disconnect"]);
  });
  it("answers are parsed by the strict schema, the connect and disconnect answers are not cacheable, and no answer or audit holds a token", () => {
    expect((route.match(/telegramConnectionStateSchema\.parse/g) ?? []).length).toBe(3);
    expect((route.match(/no-store/g) ?? []).length).toBe(2);
    expect(service).not.toMatch(/after:\s*\{[^}]*(token|secret)/i);
    expect(service).not.toMatch(/logger|console\./);
  });
  it("the service checks the token shape before any outside call and the bot id after getMe", () => {
    expect(service.indexOf("isBotToken(token)")).toBeLessThan(
      service.indexOf("client.getMe(token)"),
    );
    expect(service).toContain("info.id !== botId");
    expect(service.indexOf("client.getMe(token)")).toBeLessThan(
      service.indexOf("repo.upsertPending"),
    );
    expect(service.indexOf("credentials.put(")).toBeLessThan(service.indexOf("client.setWebhook("));
    expect(service.indexOf("client.setWebhook(")).toBeLessThan(
      service.indexOf('"connected", null'),
    );
  });
  it("server: the provider is registered, the secret lookup wraps the framework's resolver, the service is passed, the address comes from config", () => {
    const server = read("server.ts");
    expect(server).toContain("webhookProviders.register(createTelegramProvider());");
    expect(server).toContain("telegramWebhookSecrets(gatewayWebhookSecrets(");
    expect(server).toContain("telegramConnectionService: createTelegramConnectionService(");
    expect(server).toContain("publicApiUrl: config.PUBLIC_API_URL ?? null");
    expect(read("config.ts")).toContain("PUBLIC_API_URL must be https");
    expect(read("app.ts")).toContain(
      'api.use("/shops/:shopId/telegram", telegramConnectionRouter(',
    );
  });
});
