import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { WebhookParseError } from "../../webhooks/provider.js";
import { WebhookRegistry } from "../../webhooks/registry.js";
import { verifyWebhook } from "../../webhooks/signature.js";
import { PHONE_ID, textMsg, waBody } from "./fixtures.js";
import { WHATSAPP_PROVIDER_KEY, createWhatsAppProvider } from "./provider.js";

const SECRET = Buffer.from("app-secret-of-the-meta-app-1234");
const TOKEN = "verify-token-0123456789";
const provider = createWhatsAppProvider({ verifyToken: TOKEN });
const body = (o: unknown) => Buffer.from(JSON.stringify(o));
const sign = (raw: Buffer, secret: Buffer = SECRET) =>
  `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;

describe("whatsapp provider contract", () => {
  it("passes the registry check at start", () => {
    const r = new WebhookRegistry().register(provider);
    expect(r.keys()).toEqual([WHATSAPP_PROVIDER_KEY]);
    expect(provider.secretScope).toBe("app");
  });

  it("accepts a good signature and refuses a wrong one, a missing one and a plain hex one", () => {
    const raw = body(waBody([textMsg("wamid.1", "hi")]));
    expect(
      verifyWebhook(
        provider.scheme,
        [SECRET],
        raw,
        { "x-hub-signature-256": sign(raw) },
        Date.now(),
      ),
    ).toEqual({ ok: true });
    expect(
      verifyWebhook(
        provider.scheme,
        [SECRET],
        raw,
        { "x-hub-signature-256": sign(raw, Buffer.from("another-secret-of-16-chars")) },
        Date.now(),
      ).ok,
    ).toBe(false);
    expect(verifyWebhook(provider.scheme, [SECRET], raw, {}, Date.now()).ok).toBe(false);
    expect(
      verifyWebhook(
        provider.scheme,
        [SECRET],
        raw,
        { "x-hub-signature-256": sign(raw).slice("sha256=".length) },
        Date.now(),
      ).ok,
    ).toBe(false);
  });

  it("refuses everything when no secret is set", () => {
    const raw = body(waBody([textMsg("wamid.1", "hi")]));
    expect(
      verifyWebhook(provider.scheme, [], raw, { "x-hub-signature-256": sign(raw) }, Date.now()).ok,
    ).toBe(false);
  });
});

describe("parse", () => {
  it("names the event and the connected number, and keeps no dedupe key of its own", () => {
    const p = provider.parse(body(waBody([textMsg("wamid.1", "hi")])), {});
    expect(p).toMatchObject({
      eventType: "messages",
      dedupeKey: null,
      externalAccountId: PHONE_ID,
    });
    expect(p.occurredAt).toEqual(new Date(1768472100 * 1000));
  });

  it("a status event is named statuses", () => {
    expect(
      provider.parse(body(waBody([], { statuses: [{ id: "wamid.1", status: "read" }] })), {})
        .eventType,
    ).toBe("statuses");
  });

  it("a body that names two numbers has no account (stored unresolved, never guessed)", () => {
    const two = {
      object: "whatsapp_business_account",
      entry: [
        waBody([textMsg("a", "x")], { phoneId: "111" })["entry"],
        waBody([textMsg("b", "x")], { phoneId: "222" })["entry"],
      ].flat(),
    };
    expect(provider.parse(body(two), {}).externalAccountId).toBeNull();
  });

  it("refuses a body that is not JSON or not a WhatsApp event", () => {
    expect(() => provider.parse(Buffer.from("nope"), {})).toThrow(WebhookParseError);
    expect(() => provider.parse(body({ object: "page", entry: [] }), {})).toThrow(
      WebhookParseError,
    );
  });
});

describe("challenge (GET handshake)", () => {
  const ask = (q: Record<string, string | undefined>, p = provider) =>
    p.challenge?.(q, { appSecrets: () => Promise.resolve([]) });

  it("echoes the challenge for the right token", async () => {
    expect(
      await ask({
        "hub.mode": "subscribe",
        "hub.verify_token": TOKEN,
        "hub.challenge": "1158201444",
      }),
    ).toEqual({ status: 200, body: "1158201444" });
  });

  it("answers nothing for a wrong token, a wrong mode, a missing part or a challenge that is not a plain token", async () => {
    expect(
      await ask({
        "hub.mode": "subscribe",
        "hub.verify_token": "wrong-token-0123456789",
        "hub.challenge": "1",
      }),
    ).toBeNull();
    expect(
      await ask({ "hub.mode": "unsubscribe", "hub.verify_token": TOKEN, "hub.challenge": "1" }),
    ).toBeNull();
    expect(await ask({ "hub.mode": "subscribe", "hub.challenge": "1" })).toBeNull();
    expect(
      await ask({
        "hub.mode": "subscribe",
        "hub.verify_token": TOKEN,
        "hub.challenge": "<script>",
      }),
    ).toBeNull();
  });

  it("answers nothing when no verify token is configured or it is too short", async () => {
    const q = { "hub.mode": "subscribe", "hub.verify_token": "short", "hub.challenge": "1" };
    expect(await ask(q, createWhatsAppProvider({}))).toBeNull();
    expect(await ask(q, createWhatsAppProvider({ verifyToken: "short" }))).toBeNull();
  });
});
