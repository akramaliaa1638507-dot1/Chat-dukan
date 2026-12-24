import { describe, expect, it } from "vitest";
import { TelegramError, createTelegramClient } from "./client.js";

const TOKEN = "123456789:AAH-abcdefghijklmnopqrstuvwxyz012345";
const SECRET = "123456789_" + "ab".repeat(24);
const mk = (answer: { status: number; body: unknown } | Error) => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (answer instanceof Error) throw answer;
    return new Response(
      typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body),
      { status: answer.status },
    );
  }) as unknown as typeof fetch;
  return { calls, client: createTelegramClient({ fetchImpl }) };
};
const BOT = {
  ok: true,
  result: { id: 123456789, is_bot: true, first_name: "Ali Store Bot", username: "ali_store_bot" },
};

describe("telegram client", () => {
  it("getMe reads the bot id, username and name from the bot's own method URL, without redirects", async () => {
    const { client, calls } = mk({ status: 200, body: BOT });
    expect(await client.getMe(TOKEN)).toEqual({
      id: "123456789",
      username: "ali_store_bot",
      name: "Ali Store Bot",
    });
    expect(calls[0]!.url).toBe(`https://api.telegram.org/bot${TOKEN}/getMe`);
    expect(calls[0]!.init.redirect).toBe("error");
  });
  it("getMe refuses an answer that is not a bot", async () => {
    for (const body of [
      { ok: true, result: { id: 1, is_bot: false, first_name: "x" } },
      { ok: true, result: {} },
      { ok: true, result: null },
      { ok: true },
    ]) {
      await expect(
        mk({ status: 200, body }).client.getMe(TOKEN),
        JSON.stringify(body),
      ).rejects.toMatchObject({ kind: "rejected", reason: "not_a_bot" });
    }
  });
  it("a bad token is rejected, Telegram down is unavailable, a network error is unavailable", async () => {
    await expect(
      mk({ status: 401, body: { ok: false } }).client.getMe(TOKEN),
    ).rejects.toMatchObject({ kind: "rejected", reason: "bad_token" });
    await expect(
      mk({ status: 502, body: "bad gateway" }).client.getMe(TOKEN),
    ).rejects.toMatchObject({ kind: "unavailable" });
    await expect(
      mk({ status: 429, body: { ok: false, parameters: { retry_after: 2 } } }).client.getMe(TOKEN),
    ).rejects.toMatchObject({ kind: "unavailable" });
    await expect(mk(new Error("down")).client.getMe(TOKEN)).rejects.toMatchObject({
      kind: "unavailable",
      reason: "network",
    });
  });
  it("setWebhook sends the address and the secret; deleteWebhook drops the backlog", async () => {
    const a = mk({ status: 200, body: { ok: true, result: true } });
    await a.client.setWebhook(TOKEN, "https://api.example.com/v1/webhooks/telegram", SECRET);
    expect(JSON.parse(String(a.calls[0]!.init.body))).toMatchObject({
      url: "https://api.example.com/v1/webhooks/telegram",
      secret_token: SECRET,
      allowed_updates: ["message"],
    });
    const b = mk({ status: 200, body: { ok: true, result: true } });
    await b.client.deleteWebhook(TOKEN);
    expect(b.calls[0]!.url).toContain("/deleteWebhook");
  });
  it("an error never holds the token, the address or Telegram's text", async () => {
    const e = await mk({
      status: 400,
      body: { ok: false, description: `Bad Request: ${TOKEN} echoed` },
    })
      .client.setWebhook(TOKEN, "https://x.example.com/h", SECRET)
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(TelegramError);
    expect(String(e)).not.toContain("AAH");
    expect(String(e)).not.toContain("echoed");
  });
  it("sendText gives the outcome and never throws for Telegram's answers: ok, wait, final failures, network", async () => {
    expect(
      await mk({ status: 200, body: { ok: true, result: { message_id: 77 } } }).client.sendText(
        TOKEN,
        "555",
        "hi",
      ),
    ).toEqual({ kind: "ok", messageId: "77" });
    expect(
      await mk({
        status: 429,
        body: { ok: false, parameters: { retry_after: 4 } },
      }).client.sendText(TOKEN, "555", "hi"),
    ).toEqual({ kind: "retry_later", afterSeconds: 4 });
    expect(
      await mk({
        status: 403,
        body: { ok: false, description: "Forbidden: bot was blocked by the user" },
      }).client.sendText(TOKEN, "555", "hi"),
    ).toMatchObject({ kind: "failed", reason: "bot_blocked" });
    expect(await mk(new Error("down")).client.sendText(TOKEN, "555", "hi")).toEqual({
      kind: "retry_later",
      afterSeconds: null,
    });
  });
  it("sendText sends one JSON message to the chat id as a number", async () => {
    const { client, calls } = mk({ status: 200, body: { ok: true, result: { message_id: 1 } } });
    await client.sendText(TOKEN, "-100123", "salam");
    expect(calls[0]!.url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({
      chat_id: -100123,
      text: "salam",
    });
  });
});
