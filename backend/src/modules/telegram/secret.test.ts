import { describe, expect, it } from "vitest";
import {
  TELEGRAM_SECRET_HEADER,
  generateWebhookSecret,
  isValidSecretToken,
  peekBotId,
  verifyTelegramSecret,
} from "./secret.js";

const BOT = "123456789";
const fixed = (n: number) => Buffer.alloc(n, 0xab);

describe("telegram webhook secret", () => {
  it("is the bot id, an underscore and 48 hex characters, and Telegram accepts it as secret_token", () => {
    const s = generateWebhookSecret(BOT, fixed);
    expect(s).toBe(`${BOT}_${"ab".repeat(24)}`);
    expect(isValidSecretToken(s)).toBe(true);
    expect(s.length).toBeLessThanOrEqual(256);
  });
  it("two secrets for the same bot differ (real randomness)", () => {
    expect(generateWebhookSecret(BOT)).not.toBe(generateWebhookSecret(BOT));
  });
  it("refuses a bot id that is not 5 to 20 digits", () => {
    for (const id of ["", "1234", "12a456", "1".repeat(21), "123456789_1"])
      expect(() => generateWebhookSecret(id), id).toThrow();
  });
  it("peekBotId reads the locator only from a header shaped like ours", () => {
    const s = generateWebhookSecret(BOT, fixed);
    expect(peekBotId({ [TELEGRAM_SECRET_HEADER]: s })).toBe(BOT);
    for (const h of [
      undefined,
      "",
      "abc",
      `${BOT}_short`,
      `${BOT}_${"AB".repeat(24)}`,
      `x${s}`,
      `${s}x`,
    ])
      expect(peekBotId({ [TELEGRAM_SECRET_HEADER]: h }), String(h)).toBeNull();
    expect(peekBotId({ [TELEGRAM_SECRET_HEADER]: [s, s] as unknown as string })).toBeNull();
  });
  it("verify needs the WHOLE header to equal a stored secret; a right locator alone proves nothing", () => {
    const s = generateWebhookSecret(BOT, fixed);
    const other = generateWebhookSecret(BOT);
    expect(verifyTelegramSecret({ [TELEGRAM_SECRET_HEADER]: s }, [Buffer.from(s)])).toBe("ok");
    expect(
      verifyTelegramSecret({ [TELEGRAM_SECRET_HEADER]: s }, [Buffer.from(other), Buffer.from(s)]),
    ).toBe("ok");
    expect(verifyTelegramSecret({ [TELEGRAM_SECRET_HEADER]: s }, [Buffer.from(other)])).toBe(
      "bad_signature",
    );
    expect(
      verifyTelegramSecret({ [TELEGRAM_SECRET_HEADER]: `${BOT}_${"00".repeat(24)}` }, [
        Buffer.from(s),
      ]),
    ).toBe("bad_signature");
    expect(verifyTelegramSecret({}, [Buffer.from(s)])).toBe("bad_signature");
    expect(verifyTelegramSecret({ [TELEGRAM_SECRET_HEADER]: s }, [])).toBe("bad_signature");
  });
  it("secret_token rules: letters, digits, underscore, dash, 1 to 256", () => {
    expect(isValidSecretToken("a-B_9")).toBe(true);
    for (const t of ["", "a b", "a.b", "é", "x".repeat(257)])
      expect(isValidSecretToken(t), t).toBe(false);
  });
});
