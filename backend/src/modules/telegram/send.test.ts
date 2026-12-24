import { pino } from "pino";
import { describe, expect, it, vi } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { PermanentJobError, RetryLaterError } from "../../jobs/errors.js";
import type { OutboxJobContext } from "../../jobs/registry.js";
import type { CredentialStore } from "../../secrets/credentials.js";
import type { SendJob } from "../whatsapp/send-repo.js";
import type { TelegramOutcome } from "./api.js";
import { serializeTelegramCredentials } from "./credentials.js";
import { generateWebhookSecret } from "./secret.js";
import { createTelegramSendHandler } from "./send.js";

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TOKEN = "123456789:AAH-abcdefghijklmnopqrstuvwxyz012345";
const CREDS = serializeTelegramCredentials({
  botToken: TOKEN,
  webhookSecret: generateWebhookSecret("123456789"),
  previousWebhookSecret: null,
});
const job = (over: Partial<SendJob> = {}): SendJob => ({
  direction: "out",
  channel_key: "telegram",
  content_type: "text",
  text: "salam",
  delivery_status: "queued",
  external_message_id: null,
  last_inbound_at: null,
  recipient: "555",
  integration_account_id: "acc",
  phone_number_id: "123456789",
  account_status: "connected",
  template_name: null,
  template_language: null,
  template_status: null,
  template_params: null,
  ...over,
});

function setup(
  opts: { job?: SendJob | null; outcomes?: TelegramOutcome[]; creds?: string | null } = {},
) {
  const sent: { chat: string; text: string }[] = [];
  const outcomes = [...(opts.outcomes ?? [{ kind: "ok", messageId: "77" } as TelegramOutcome])];
  const repo = {
    load: vi.fn(async () => (opts.job === undefined ? job() : opts.job)),
    markSent: vi.fn(async () => true),
    markFailed: vi.fn(async () => true),
  };
  const client = {
    sendText: vi.fn(async (_t: string, chat: string, text: string) => {
      sent.push({ chat, text });
      return outcomes.shift() ?? ({ kind: "ok", messageId: "1" } as TelegramOutcome);
    }),
  };
  const credentials = {
    get: vi.fn(async () => (opts.creds === undefined ? CREDS : opts.creds)),
    put: vi.fn(),
    revoke: vi.fn(),
  } as unknown as CredentialStore;
  const sleeps: number[] = [];
  const warn = vi.fn();
  const handler = createTelegramSendHandler({
    repo,
    client,
    credentials,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  const run = (payload: Record<string, unknown> = { messageId: "m1" }) =>
    handler({
      shopId: SHOP,
      inTx: (fn: (q: Queryable) => Promise<unknown>) => fn({} as Queryable),
      signal: new AbortController().signal,
      logger: Object.assign(pino({ level: "silent" }), { warn }),
      event: { payload },
    } as unknown as OutboxJobContext);
  return { run, repo, client, sent, sleeps, warn, credentials };
}

describe("telegram send handler", () => {
  it("sends the stored text to the chat and stores `<chat id>:<message id>` as sent", async () => {
    const t = setup();
    await t.run();
    expect(t.sent).toEqual([{ chat: "555", text: "salam" }]);
    expect(t.client.sendText).toHaveBeenCalledWith(TOKEN, "555", "salam");
    expect(t.repo.markSent).toHaveBeenCalledWith(expect.anything(), SHOP, "m1", "555:77");
    expect(t.repo.markFailed).not.toHaveBeenCalled();
  });
  it("an event without a message id, or for another channel or an incoming message, is permanent", async () => {
    await expect(setup().run({})).rejects.toBeInstanceOf(PermanentJobError);
    await expect(setup({ job: job({ channel_key: "whatsapp" }) }).run()).rejects.toBeInstanceOf(
      PermanentJobError,
    );
    await expect(setup({ job: job({ direction: "in" }) }).run()).rejects.toBeInstanceOf(
      PermanentJobError,
    );
  });
  it("a message that is gone, or no longer queued, is left alone", async () => {
    for (const j of [
      null,
      job({ delivery_status: "sent" }),
      job({ external_message_id: "555:1" }),
    ]) {
      const t = setup({ job: j });
      await t.run();
      expect(t.client.sendText).not.toHaveBeenCalled();
      expect(t.repo.markSent).not.toHaveBeenCalled();
      expect(t.repo.markFailed).not.toHaveBeenCalled();
    }
  });
  it("final failures before any call: unsupported content, not connected, no credential, a token of another bot", async () => {
    const cases: [string, ReturnType<typeof setup>][] = [
      ["unsupported_content", setup({ job: job({ content_type: "image" }) })],
      ["unsupported_content", setup({ job: job({ text: null }) })],
      ["telegram_not_connected", setup({ job: job({ account_status: "error" }) })],
      ["telegram_not_connected", setup({ job: job({ integration_account_id: null }) })],
      ["telegram_no_credential", setup({ creds: null })],
      ["telegram_no_credential", setup({ creds: "damaged" })],
      ["telegram_not_connected", setup({ job: job({ phone_number_id: "555555555" }) })],
      ["telegram_rejected", setup({ job: job({ recipient: "abc" }) })],
    ];
    for (const [reason, t] of cases) {
      await t.run();
      expect(t.repo.markFailed, reason).toHaveBeenCalledWith(expect.anything(), SHOP, "m1", reason);
      expect(t.client.sendText).not.toHaveBeenCalled();
    }
  });
  it("Telegram's final answers become short codes: blocked, chat gone, bad token, anything else rejected", async () => {
    for (const [reason, want] of [
      ["bot_blocked", "bot_blocked"],
      ["chat_not_found", "chat_not_found"],
      ["bad_token", "bad_token"],
      ["bad_request", "telegram_rejected"],
      ["unknown", "telegram_rejected"],
    ] as const) {
      const t = setup({ outcomes: [{ kind: "failed", reason, status: 400 }] });
      await t.run();
      expect(t.repo.markFailed, reason).toHaveBeenCalledWith(expect.anything(), SHOP, "m1", want);
      expect(t.repo.markSent).not.toHaveBeenCalled();
    }
  });
  it("slow down or not reachable: the event is tried again, after the wait Telegram named", async () => {
    const a = setup({ outcomes: [{ kind: "retry_later", afterSeconds: 7 }] });
    await expect(a.run()).rejects.toMatchObject({ name: "RetryLaterError", retryAfterSeconds: 7 });
    const b = setup({ outcomes: [{ kind: "retry_later", afterSeconds: null }] });
    await expect(b.run()).rejects.toBeInstanceOf(RetryLaterError);
    expect(a.repo.markSent).not.toHaveBeenCalled();
    expect(a.repo.markFailed).not.toHaveBeenCalled();
  });
  it("long text goes in parts of at most 4096 characters, a second apart, and the first part's id is stored", async () => {
    const t = setup({
      job: job({ text: "a".repeat(9000) }),
      outcomes: [
        { kind: "ok", messageId: "10" },
        { kind: "ok", messageId: "11" },
        { kind: "ok", messageId: "12" },
      ],
    });
    await t.run();
    expect(t.sent.map((s) => s.text.length)).toEqual([4096, 4096, 808]);
    expect(t.sleeps).toEqual([1100, 1100]);
    expect(t.repo.markSent).toHaveBeenCalledWith(expect.anything(), SHOP, "m1", "555:10");
  });
  it("if a LATER part fails the message is kept as sent (no duplicate of the first part) and it is logged", async () => {
    const t = setup({
      job: job({ text: "a".repeat(5000) }),
      outcomes: [
        { kind: "ok", messageId: "10" },
        { kind: "retry_later", afterSeconds: 3 },
      ],
    });
    await t.run();
    expect(t.repo.markSent).toHaveBeenCalledWith(expect.anything(), SHOP, "m1", "555:10");
    expect(t.warn).toHaveBeenCalledOnce();
    expect(JSON.stringify(t.warn.mock.calls)).not.toContain("aaaa");
  });
  it("the token only goes to Telegram: it is in no log line and no stored failure text", async () => {
    const t = setup({ outcomes: [{ kind: "failed", reason: "bad_token", status: 401 }] });
    await t.run();
    expect(JSON.stringify(t.repo.markFailed.mock.calls)).not.toContain("AAH");
  });
});
