import { describe, expect, it } from "vitest";
import {
  botIdOfToken,
  buildDeleteWebhook,
  buildGetMe,
  buildSendMessage,
  buildSendMessages,
  buildSetWebhook,
  isBotToken,
  readResponse,
  splitText,
} from "./api.js";

const TOKEN = "123456789:AAH-abcdefghijklmnopqrstuvwxyz012345";

describe("telegram api requests", () => {
  it("a bot token has an id, a colon and a long secret part; the id is read from it", () => {
    expect(isBotToken(TOKEN)).toBe(true);
    expect(botIdOfToken(TOKEN)).toBe("123456789");
    for (const t of [
      "",
      "abc",
      "123:short",
      "123456789:" + "x".repeat(101),
      "123456789:has space aaaaaaaaaaaaaaaaaaaa",
      " " + TOKEN,
    ]) {
      expect(isBotToken(t), t).toBe(false);
      expect(botIdOfToken(t)).toBeNull();
    }
  });
  it("getMe and deleteWebhook are POSTs to the bot's own method URL", () => {
    expect(buildGetMe(TOKEN)).toMatchObject({
      url: `https://api.telegram.org/bot${TOKEN}/getMe`,
      method: "POST",
      body: "{}",
    });
    expect(JSON.parse(buildDeleteWebhook(TOKEN).body)).toEqual({ drop_pending_updates: true });
    expect(() => buildGetMe("nope")).toThrow("not a bot token");
  });
  it("setWebhook asks for messages only, drops the backlog, and sends the secret", () => {
    const r = buildSetWebhook({
      token: TOKEN,
      url: "https://api.example.com/v1/webhooks/telegram",
      secret: "123456789_" + "ab".repeat(24),
    });
    expect(r.url).toBe(`https://api.telegram.org/bot${TOKEN}/setWebhook`);
    expect(JSON.parse(r.body)).toEqual({
      url: "https://api.example.com/v1/webhooks/telegram",
      secret_token: "123456789_" + "ab".repeat(24),
      allowed_updates: ["message"],
      drop_pending_updates: true,
      max_connections: 20,
    });
  });
  it("setWebhook refuses http, a port Telegram does not support and a secret with a bad character", () => {
    const base = { token: TOKEN, secret: "good_secret-1" };
    expect(() => buildSetWebhook({ ...base, url: "http://x.example.com/h" })).toThrow("https");
    expect(() => buildSetWebhook({ ...base, url: "https://x.example.com:3000/h" })).toThrow("port");
    expect(() => buildSetWebhook({ ...base, url: "https://x.example.com:8443/h" })).not.toThrow();
    expect(() =>
      buildSetWebhook({ ...base, url: "https://x.example.com/h", secret: "bad secret" }),
    ).toThrow("secret_token");
    expect(() => buildSetWebhook({ ...base, url: "not a url" })).toThrow();
  });
  it("splitText keeps short text whole, cuts long text at a line break or space, and never exceeds the limit", () => {
    expect(splitText("hello")).toEqual(["hello"]);
    expect(splitText("   ")).toEqual([]);
    const long = "word ".repeat(900).trim();
    const parts = splitText(long);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) {
      expect(p.length).toBeLessThanOrEqual(4096);
      expect(p.length).toBeGreaterThan(0);
      expect(p.endsWith(" ")).toBe(false);
    }
    expect(parts.join(" ")).toBe(long);
    expect(splitText("a".repeat(9000)).map((p) => p.length)).toEqual([4096, 4096, 808]);
  });
  it("splitText never splits a surrogate pair", () => {
    const parts = splitText("😀".repeat(3000));
    for (const p of parts) expect(p).toMatch(/^(?:😀)+$/u);
    expect(parts.join("")).toBe("😀".repeat(3000));
  });
  it("sendMessage: one request per part, chat id as a number, previews off", () => {
    const rs = buildSendMessages({ token: TOKEN, chatId: "555", text: "a".repeat(5000) });
    expect(rs).toHaveLength(2);
    expect(JSON.parse(rs[0]!.body)).toMatchObject({
      chat_id: 555,
      link_preview_options: { is_disabled: true },
    });
    expect(rs[0]!.url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(buildSendMessages({ token: TOKEN, chatId: "-100123", text: "x" })).toHaveLength(1);
    expect(buildSendMessages({ token: TOKEN, chatId: "555", text: "  " })).toEqual([]);
  });
  it("sendMessage refuses a chat id that is not a safe integer", () => {
    for (const id of ["", "abc", "12.5", "99999999999999999999"])
      expect(() => buildSendMessages({ token: TOKEN, chatId: id, text: "x" }), id).toThrow();
  });
  it("readResponse: ok, retry later with the wait, and the final failures", () => {
    expect(readResponse(200, { ok: true, result: { message_id: 77 } })).toEqual({
      kind: "ok",
      messageId: "77",
    });
    expect(readResponse(200, { ok: true, result: true })).toEqual({ kind: "ok", messageId: null });
    expect(readResponse(429, { ok: false, parameters: { retry_after: 3 } })).toEqual({
      kind: "retry_later",
      afterSeconds: 3,
    });
    expect(readResponse(429, { ok: false })).toEqual({ kind: "retry_later", afterSeconds: null });
    expect(readResponse(429, { ok: false, parameters: { retry_after: -1 } })).toEqual({
      kind: "retry_later",
      afterSeconds: null,
    });
    expect(readResponse(502, "bad gateway")).toEqual({ kind: "retry_later", afterSeconds: null });
    expect(readResponse(401, { ok: false })).toMatchObject({ kind: "failed", reason: "bad_token" });
    expect(
      readResponse(403, { ok: false, description: "Forbidden: bot was blocked by the user" }),
    ).toMatchObject({ reason: "bot_blocked" });
    expect(
      readResponse(400, { ok: false, description: "Bad Request: chat not found" }),
    ).toMatchObject({ reason: "chat_not_found" });
    expect(
      readResponse(400, { ok: false, description: "Bad Request: text is empty" }),
    ).toMatchObject({ reason: "bad_request" });
    expect(readResponse(418, null)).toMatchObject({
      kind: "failed",
      reason: "unknown",
      status: 418,
    });
  });
  it("the failure result never carries Telegram's description text", () => {
    const r = readResponse(400, { ok: false, description: `Bad Request: bot${TOKEN} echoed` });
    expect(JSON.stringify(r)).not.toContain("AAH");
  });
  it("buildSendMessage is one message of 1 to 4096 characters", () => {
    expect(
      JSON.parse(buildSendMessage({ token: TOKEN, chatId: "555", text: "x".repeat(4096) }).body)
        .text,
    ).toHaveLength(4096);
    expect(() => buildSendMessage({ token: TOKEN, chatId: "555", text: "" })).toThrow("text");
    expect(() => buildSendMessage({ token: TOKEN, chatId: "555", text: "x".repeat(4097) })).toThrow(
      "text",
    );
    expect(() => buildSendMessage({ token: TOKEN, chatId: "5.5", text: "x" })).toThrow("chat id");
  });
});
