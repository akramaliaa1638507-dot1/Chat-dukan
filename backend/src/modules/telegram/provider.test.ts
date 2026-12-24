import { describe, expect, it } from "vitest";
import { verifyWebhook } from "../../webhooks/signature.js";
import { WebhookParseError } from "../../webhooks/provider.js";
import { createTelegramProvider } from "./provider.js";
import { TELEGRAM_SECRET_HEADER, generateWebhookSecret } from "./secret.js";

const provider = createTelegramProvider();
const secret = generateWebhookSecret("123456789");
const headers = { [TELEGRAM_SECRET_HEADER]: secret };
const update = {
  update_id: 42,
  message: {
    message_id: 3,
    date: 1_766_000_000,
    chat: { id: 9, type: "private" },
    from: { id: 9, is_bot: false, first_name: "Sara" },
    text: "salam",
  },
};
const raw = (o: unknown) => Buffer.from(JSON.stringify(o));

describe("telegram provider", () => {
  it("is a per-shop secret provider with a small body limit and the custom shared-secret scheme", () => {
    expect(provider).toMatchObject({
      key: "telegram",
      secretScope: "account",
      maxBodyBytes: 65536,
    });
    expect(provider.scheme.kind).toBe("custom");
    expect(provider.challenge).toBeUndefined();
  });
  it("peekAccount is the bot id of the header; the framework check accepts the stored secret and refuses everything else", () => {
    expect(provider.peekAccount?.(raw(update), headers)).toBe("123456789");
    expect(verifyWebhook(provider.scheme, [Buffer.from(secret)], raw(update), headers, 0)).toEqual({
      ok: true,
    });
    expect(
      verifyWebhook(
        provider.scheme,
        [Buffer.from(generateWebhookSecret("123456789"))],
        raw(update),
        headers,
        0,
      ),
    ).toEqual({ ok: false, reason: "bad_signature" });
    expect(verifyWebhook(provider.scheme, [Buffer.from(secret)], raw(update), {}, 0)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
    expect(verifyWebhook(provider.scheme, [], raw(update), headers, 0)).toEqual({
      ok: false,
      reason: "no_secret",
    });
  });
  it("parse: a message keeps the update id as the dedupe key and the bot as the account", () => {
    const p = provider.parse(raw(update), headers);
    expect(p).toMatchObject({
      eventType: "message",
      dedupeKey: "42",
      externalAccountId: "123456789",
    });
    expect(p.occurredAt?.getTime()).toBe(1_766_000_000_000);
    expect(p.payload).toMatchObject({
      update_id: "42",
      message: { externalMessageId: "9:3", text: "salam" },
    });
  });
  it("parse: an update we ignore is kept only as a note, never the message", () => {
    const p = provider.parse(
      raw({ update_id: 43, edited_message: { text: "secret words" } }),
      headers,
    );
    expect(p.eventType).toBe("ignored");
    expect(JSON.stringify(p.payload)).not.toContain("secret words");
  });
  it("parse refuses a body that is not JSON or not an update", () => {
    expect(() => provider.parse(Buffer.from("nope"), headers)).toThrow(WebhookParseError);
    expect(() => provider.parse(raw({ hello: 1 }), headers)).toThrow(WebhookParseError);
  });
});
