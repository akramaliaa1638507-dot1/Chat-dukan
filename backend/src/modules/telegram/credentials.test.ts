import { describe, expect, it } from "vitest";
import type { WebhookSecretResolver } from "../../webhooks/secrets.js";
import {
  loadTelegramCredentials,
  parseTelegramCredentials,
  serializeTelegramCredentials,
  telegramWebhookSecrets,
} from "./credentials.js";
import { generateWebhookSecret } from "./secret.js";

const TOKEN = "123456789:AAH-abcdefghijklmnopqrstuvwxyz012345";
const SECRET = generateWebhookSecret("123456789");
const PREV = generateWebhookSecret("123456789");
const good = { botToken: TOKEN, webhookSecret: SECRET, previousWebhookSecret: null };
const A = { shopId: "s", integrationAccountId: "a", providerKey: "telegram" };
const base: WebhookSecretResolver = {
  appSecrets: async () => [Buffer.from("app")],
  accountSecrets: async () => [Buffer.from("base-account")],
};
const store = (text: string | null | Error) => ({
  get: async () => {
    if (text instanceof Error) throw text;
    return text;
  },
});

describe("telegram credentials", () => {
  it("round trips, with and without the previous secret", () => {
    expect(parseTelegramCredentials(serializeTelegramCredentials(good))).toEqual(good);
    const withPrev = { ...good, previousWebhookSecret: PREV };
    expect(parseTelegramCredentials(serializeTelegramCredentials(withPrev))).toEqual(withPrev);
  });
  it("refuses damaged text, extra keys, a bad token, a bad secret and a secret of another bot", () => {
    const j = (o: unknown) => JSON.stringify(o);
    const other = generateWebhookSecret("555555555");
    for (const t of [
      "",
      "nope",
      "[]",
      "null",
      j({}),
      j({ bot_token: TOKEN }),
      j({ bot_token: "x", webhook_secret: SECRET }),
      j({ bot_token: TOKEN, webhook_secret: "short" }),
      j({ bot_token: TOKEN, webhook_secret: other }),
      j({ bot_token: TOKEN, webhook_secret: SECRET, previous_webhook_secret: other }),
      j({ bot_token: TOKEN, webhook_secret: SECRET, previous_webhook_secret: 5 }),
      j({ bot_token: TOKEN, webhook_secret: SECRET, extra: "x" }),
    ]) {
      expect(parseTelegramCredentials(t), t).toBeNull();
    }
  });
  it("the failure never echoes the text", () => {
    expect(String(parseTelegramCredentials(`{"bot_token":"${TOKEN}"`))).toBe("null");
  });
  it("load returns null for nothing stored or damaged text", async () => {
    expect(await loadTelegramCredentials(store(null), "s", "a")).toBeNull();
    expect(await loadTelegramCredentials(store("junk"), "s", "a")).toBeNull();
    expect(
      await loadTelegramCredentials(store(serializeTelegramCredentials(good)), "s", "a"),
    ).toEqual(good);
  });
});

describe("telegramWebhookSecrets", () => {
  it("answers Telegram accounts from the store: current secret, then the previous one", async () => {
    const r = telegramWebhookSecrets(
      base,
      store(serializeTelegramCredentials({ ...good, previousWebhookSecret: PREV })),
    );
    expect((await r.accountSecrets(A)).map(String)).toEqual([SECRET, PREV]);
    expect(
      (
        await telegramWebhookSecrets(
          base,
          store(serializeTelegramCredentials(good)),
        ).accountSecrets(A)
      ).map(String),
    ).toEqual([SECRET]);
  });
  it("fails closed: no store, nothing stored, damaged text or a read error give no secret", async () => {
    expect(await telegramWebhookSecrets(base, null).accountSecrets(A)).toEqual([]);
    expect(await telegramWebhookSecrets(base, store(null)).accountSecrets(A)).toEqual([]);
    expect(await telegramWebhookSecrets(base, store("junk")).accountSecrets(A)).toEqual([]);
    expect(
      await telegramWebhookSecrets(base, store(new Error("db down"))).accountSecrets(A),
    ).toEqual([]);
  });
  it("every other provider is answered by the base resolver", async () => {
    const r = telegramWebhookSecrets(base, store(serializeTelegramCredentials(good)));
    expect((await r.accountSecrets({ ...A, providerKey: "whatsapp" })).map(String)).toEqual([
      "base-account",
    ]);
    expect((await r.appSecrets("meta")).map(String)).toEqual(["app"]);
  });
});
