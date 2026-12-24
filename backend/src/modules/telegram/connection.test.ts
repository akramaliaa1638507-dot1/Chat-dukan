import { beforeEach, describe, expect, it } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { HttpError } from "../../problem.js";
import type { CredentialActor, CredentialStore } from "../../secrets/credentials.js";
import { FakePrivacyEnv } from "../../test-support/fake-privacy.js";
import { TelegramError } from "./client.js";
import type { TelegramBotInfo, TelegramClient } from "./client.js";
import { BotTakenError } from "./connection-repo.js";
import type {
  TelegramAccountRow,
  TelegramAccountStatus,
  TelegramConnectionRepo,
} from "./connection-repo.js";
import { createTelegramConnectionService } from "./connection.js";
import { parseTelegramCredentials } from "./credentials.js";

const USER = "11111111-1111-4111-8111-111111111111";
const SHOP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SHOP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TOKEN = "123456789:AAH-abcdefghijklmnopqrstuvwxyz012345";
const TOKEN2 = "987654321:AAH-zyxwvutsrqponmlkjihgfedcba012345";
const URL_ = "https://api.example.com";

type Row = TelegramAccountRow & { shop_id: string };
class FakeRepo implements TelegramConnectionRepo {
  rows: Row[] = [];
  n = 0;
  seed(shop: string, bot: string, status: TelegramAccountStatus = "connected"): Row {
    this.n += 1;
    const r: Row = {
      id: `a0000000-0000-4000-8000-${String(this.n).padStart(12, "0")}`,
      shop_id: shop,
      status,
      external_account_id: bot,
      capabilities: {},
      last_error: null,
    };
    this.rows.push(r);
    return r;
  }
  list(_q: Queryable, shop: string) {
    return Promise.resolve(
      this.rows
        .filter((r) => r.shop_id === shop && r.status !== "revoked")
        .map(({ shop_id: _s, ...x }) => ({ ...x })),
    );
  }
  upsertPending(
    _q: Queryable,
    shop: string,
    bot: string,
    caps: { bot_username: string | null; bot_name: string },
  ) {
    if (
      this.rows.some(
        (r) =>
          r.shop_id !== shop &&
          r.external_account_id === bot &&
          ["pending", "connected", "error"].includes(r.status),
      )
    )
      return Promise.reject(new BotTakenError());
    const same = this.rows.find((r) => r.shop_id === shop && r.external_account_id === bot);
    if (same) {
      same.status = "pending";
      same.capabilities = { ...caps };
      same.last_error = null;
      return Promise.resolve(same.id);
    }
    const r = this.seed(shop, bot, "pending");
    r.capabilities = { ...caps };
    return Promise.resolve(r.id);
  }
  setStatus(
    _q: Queryable,
    shop: string,
    id: string,
    status: "connected" | "error" | "revoked",
    err: string | null,
  ) {
    const r = this.rows.find((x) => x.shop_id === shop && x.id === id);
    if (r) {
      r.status = status;
      r.last_error = err;
    }
    return Promise.resolve();
  }
}
class FakeCreds implements CredentialStore {
  map = new Map<string, string>();
  puts: { secret: string; actor: CredentialActor }[] = [];
  revoked: string[] = [];
  put(shop: string, acc: string, secret: string, actor: CredentialActor) {
    this.map.set(`${shop}/${acc}`, secret);
    this.puts.push({ secret, actor });
    return Promise.resolve(true);
  }
  get(shop: string, acc: string) {
    return Promise.resolve(this.map.get(`${shop}/${acc}`) ?? null);
  }
  revoke(shop: string, acc: string) {
    this.revoked.push(acc);
    return Promise.resolve(this.map.delete(`${shop}/${acc}`));
  }
}
class FakeClient implements TelegramClient {
  calls: string[] = [];
  getMeError: unknown = null;
  webhookError: unknown = null;
  getMe(token: string): Promise<TelegramBotInfo> {
    this.calls.push("getMe");
    if (this.getMeError) return Promise.reject(this.getMeError);
    return Promise.resolve({
      id: token.slice(0, token.indexOf(":")),
      username: "ali_store_bot",
      name: "Ali Store Bot",
    });
  }
  setWebhook(_t: string, url: string, secret: string) {
    this.calls.push(`set:${url}:${secret.slice(0, 9)}`);
    return this.webhookError ? Promise.reject(this.webhookError) : Promise.resolve();
  }
  deleteWebhook() {
    this.calls.push("delete");
    return Promise.resolve();
  }
  sendText() {
    return Promise.resolve({ kind: "ok" as const, messageId: "1" });
  }
}

let env: FakePrivacyEnv;
let repo: FakeRepo;
let creds: FakeCreds;
let client: FakeClient;
const make = (o: { client?: boolean; credentials?: boolean; url?: string | null } = {}) =>
  createTelegramConnectionService({
    tx: env.tx,
    repo,
    client: o.client === false ? null : client,
    credentials: o.credentials === false ? null : creds,
    publicApiUrl: o.url === undefined ? URL_ : o.url,
  });
async function rejection(p: Promise<unknown>): Promise<HttpError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpError) return e;
    throw e;
  }
  throw new Error("expected a rejection");
}
beforeEach(() => {
  env = new FakePrivacyEnv();
  repo = new FakeRepo();
  creds = new FakeCreds();
  client = new FakeClient();
});

describe("telegram connection: state", () => {
  it("is configured only with a client, keys and a public address", async () => {
    expect((await make().state(USER, { id: SHOP_A })).configured).toBe(true);
    for (const o of [{ client: false }, { credentials: false }, { url: null }])
      expect((await make(o).state(USER, { id: SHOP_A })).configured, JSON.stringify(o)).toBe(false);
  });
  it("lists only this shop's accounts, never a token", async () => {
    repo.seed(SHOP_B, "555555555");
    const out = await make().connect(USER, { id: SHOP_A }, { bot_token: TOKEN });
    const s = await make().state(USER, { id: SHOP_A });
    expect(s.accounts).toEqual([
      {
        id: out.accounts[0]!.id,
        status: "connected",
        bot_username: "ali_store_bot",
        bot_name: "Ali Store Bot",
        last_error: null,
      },
    ]);
    expect(JSON.stringify(s)).not.toContain("AAH");
  });
});

describe("telegram connection: connect", () => {
  it("asks Telegram who the bot is, stores the account and the encrypted credentials, sets the webhook, and ends connected", async () => {
    const out = await make().connect(USER, { id: SHOP_A }, { bot_token: TOKEN }, "req-1");
    expect(out.accounts[0]?.status).toBe("connected");
    expect(client.calls).toEqual(["getMe", `set:${URL_}/v1/webhooks/telegram:123456789`]);
    const stored = parseTelegramCredentials(creds.puts[0]!.secret);
    expect(stored).toMatchObject({ botToken: TOKEN, previousWebhookSecret: null });
    expect(stored?.webhookSecret.startsWith("123456789_")).toBe(true);
    expect(creds.puts[0]!.actor).toEqual({ type: "user", id: USER });
    expect(env.audits.map((a) => a.action)).toEqual([
      "telegram.connect_started",
      "telegram.connect",
    ]);
    expect(JSON.stringify(env.audits)).not.toMatch(/AAH|123456789_/);
  });
  it("a second connect of the same bot keeps the previous secret and the same account", async () => {
    await make().connect(USER, { id: SHOP_A }, { bot_token: TOKEN });
    const first = parseTelegramCredentials(creds.puts[0]!.secret)!;
    await make().connect(USER, { id: SHOP_A }, { bot_token: TOKEN });
    const second = parseTelegramCredentials(creds.puts[1]!.secret)!;
    expect(second.webhookSecret).not.toBe(first.webhookSecret);
    expect(second.previousWebhookSecret).toBe(first.webhookSecret);
    expect(repo.rows).toHaveLength(1);
  });
  it("is 503 when the server is not set up, and 422 for something that is not a bot token (before any call)", async () => {
    for (const o of [{ client: false }, { credentials: false }, { url: null }])
      expect(
        (await rejection(make(o).connect(USER, { id: SHOP_A }, { bot_token: TOKEN }))).status,
        JSON.stringify(o),
      ).toBe(503);
    expect(
      await rejection(
        make().connect(USER, { id: SHOP_A }, { bot_token: "not a token at all nope" }),
      ),
    ).toMatchObject({ status: 422, code: "telegram_token_invalid" });
    expect(client.calls).toEqual([]);
  });
  it("one bot per shop: a different bot is 409 while the first is active, and fine after it is disconnected", async () => {
    await make().connect(USER, { id: SHOP_A }, { bot_token: TOKEN });
    expect(
      await rejection(make().connect(USER, { id: SHOP_A }, { bot_token: TOKEN2 })),
    ).toMatchObject({ status: 409, code: "telegram_shop_has_bot" });
    await make().disconnect(USER, { id: SHOP_A });
    await make().connect(USER, { id: SHOP_A }, { bot_token: TOKEN2 });
    expect(repo.rows.filter((r) => r.status === "connected")).toHaveLength(1);
  });
  it("a bot of another shop is 409 telegram_bot_taken and nothing is stored", async () => {
    repo.seed(SHOP_B, "123456789");
    expect(
      await rejection(make().connect(USER, { id: SHOP_A }, { bot_token: TOKEN })),
    ).toMatchObject({ status: 409, code: "telegram_bot_taken" });
    expect(creds.puts).toEqual([]);
    expect(client.calls).toEqual(["getMe"]);
  });
  it("a token Telegram rejects is 422 and nothing is written", async () => {
    client.getMeError = new TelegramError("rejected", "bad_token", 401);
    expect(
      await rejection(make().connect(USER, { id: SHOP_A }, { bot_token: TOKEN })),
    ).toMatchObject({ status: 422, code: "telegram_token_rejected" });
    expect(repo.rows).toEqual([]);
    expect(creds.puts).toEqual([]);
  });
  it("Telegram down is 502; a setWebhook failure leaves the account in error with a short code and a retry works", async () => {
    client.getMeError = new TelegramError("unavailable", "network", null);
    expect(
      (await rejection(make().connect(USER, { id: SHOP_A }, { bot_token: TOKEN }))).status,
    ).toBe(502);
    client.getMeError = null;
    client.webhookError = new TelegramError("unavailable", "retry_later", 502);
    expect(
      (await rejection(make().connect(USER, { id: SHOP_A }, { bot_token: TOKEN }))).status,
    ).toBe(502);
    expect(repo.rows[0]).toMatchObject({ status: "error", last_error: "webhook_failed" });
    client.webhookError = null;
    const out = await make().connect(USER, { id: SHOP_A }, { bot_token: TOKEN });
    expect(out.accounts[0]).toMatchObject({ status: "connected", last_error: null });
    expect(repo.rows).toHaveLength(1);
  });
});

describe("telegram connection: disconnect", () => {
  it("removes the webhook at Telegram, revokes the stored credentials, marks the account revoked and audits it", async () => {
    const connected = await make().connect(USER, { id: SHOP_A }, { bot_token: TOKEN });
    const out = await make().disconnect(USER, { id: SHOP_A }, "req-2");
    expect(client.calls.at(-1)).toBe("delete");
    expect(creds.revoked).toEqual([connected.accounts[0]!.id]);
    expect(out.accounts).toEqual([]);
    expect(env.audits.at(-1)).toMatchObject({ action: "telegram.disconnect" });
  });
  it("still disconnects when Telegram cannot be reached", async () => {
    await make().connect(USER, { id: SHOP_A }, { bot_token: TOKEN });
    client.deleteWebhook = () => Promise.reject(new TelegramError("unavailable", "network", null));
    expect((await make().disconnect(USER, { id: SHOP_A })).accounts).toEqual([]);
    expect(creds.revoked).toHaveLength(1);
  });
  it("does nothing, and fails nothing, when there is no bot; another shop's bot is untouched", async () => {
    repo.seed(SHOP_B, "555555555");
    expect((await make().disconnect(USER, { id: SHOP_A })).accounts).toEqual([]);
    expect(repo.rows[0]?.status).toBe("connected");
  });
});
