import { beforeEach, describe, expect, it } from "vitest";
import { HttpError } from "../../problem.js";
import { DEFAULT_POLICIES } from "../../ratelimit/policy.js";
import type { Policy } from "../../ratelimit/limiter.js";
import { FakeChat } from "../../test-support/fake-chat.js";
import { FakePrivacyEnv } from "../../test-support/fake-privacy.js";
import { FakeWebChat } from "../../test-support/fake-web-chat.js";
import { createInboundService } from "../conversations/inbound.js";
import { createPublicWebChatService, createWebChatPageService } from "./service.js";
import type { PublicWebChatService } from "./service.js";

const SECRET = "s".repeat(40);
const SHOP_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SHOP_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SHOP_OFF = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const MSG_1 = "10000000-0000-4000-8000-000000000001";
const MSG_2 = "10000000-0000-4000-8000-000000000002";

let env: FakePrivacyEnv;
let chat: FakeChat;
let web: FakeWebChat;
let svc: PublicWebChatService;
let shopAllowed: boolean;
let hardAllowed: boolean;

const limiter = {
  check: (policy: Policy) =>
    Promise.resolve({
      allowed:
        policy.name === DEFAULT_POLICIES.webChatShop.name
          ? shopAllowed
          : policy.name === DEFAULT_POLICIES.customerInboundHard.name
            ? hardAllowed
            : true,
    }),
};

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
  chat = new FakeChat(env);
  web = new FakeWebChat(env);
  web.seedShop(SHOP_A, "alpha-store", { name: "Alpha", language: "ur", enabled: true });
  web.seedShop(SHOP_B, "bravo-store", { name: "Bravo", language: "en", enabled: true });
  web.seedShop(SHOP_OFF, "charlie-store", { name: "Charlie", enabled: false });
  shopAllowed = true;
  hardAllowed = true;
  const inbound = createInboundService({
    tx: env.tx,
    conversations: chat.conversationsRepo,
    customers: chat.customersRepo,
    limiter,
    policies: {
      soft: DEFAULT_POLICIES.customerInbound,
      hard: DEFAULT_POLICIES.customerInboundHard,
    },
  });
  svc = createPublicWebChatService({
    tx: env.tx,
    repo: web,
    conversations: chat.conversationsRepo,
    inbound,
    limiter,
    shopPolicy: DEFAULT_POLICIES.webChatShop,
    secret: SECRET,
  });
});

describe("opening the widget", () => {
  it("config shows only the shop's name and language", async () => {
    expect(await svc.config("alpha-store")).toEqual({ shop: { name: "Alpha", language: "ur" } });
  });

  it("a malformed slug, an unknown slug and a widget that is off are the same 404", async () => {
    const a = await rejection(svc.config("Not A Slug"));
    const b = await rejection(svc.config("no-such-store"));
    const c = await rejection(svc.config("charlie-store"));
    for (const e of [a, b, c]) expect([e.status, e.code]).toEqual([404, "not_found"]);
    expect(a.message).toBe(b.message);
    expect(b.message).toBe(c.message);
  });

  it("a suspended shop disappears", async () => {
    web.shop(SHOP_A).status = "suspended";
    expect((await rejection(svc.config("alpha-store"))).status).toBe(404);
  });

  it("a session stores nothing and is issued only for a shop that is open", async () => {
    const { token } = await svc.session("alpha-store");
    expect(token).toMatch(/^v1\./);
    expect(chat.store.customers).toHaveLength(0);
    expect((await rejection(svc.session("charlie-store"))).status).toBe(404);
  });
});

describe("sending", () => {
  it("the first message creates the customer, identity and conversation of that visitor in that shop", async () => {
    const { token } = await svc.session("alpha-store");
    const sent = await svc.send("alpha-store", token, {
      text: "Salam, price?",
      client_message_id: MSG_1,
      name: "Ayesha",
    });
    expect(sent.duplicate).toBe(false);
    expect(chat.store.customers).toHaveLength(1);
    expect(chat.store.customers[0]).toMatchObject({
      shop_id: SHOP_A,
      display_name: "Ayesha",
      source: "channel",
    });
    expect(chat.store.conversations[0]).toMatchObject({ shop_id: SHOP_A, channel_key: "web_chat" });
  });

  it("sending the same client message id again stores one message", async () => {
    const { token } = await svc.session("alpha-store");
    const a = await svc.send("alpha-store", token, { text: "Hello", client_message_id: MSG_1 });
    const b = await svc.send("alpha-store", token, { text: "Hello", client_message_id: MSG_1 });
    expect(b).toEqual({ id: a.id, duplicate: true });
    expect(chat.store.messages).toHaveLength(1);
  });

  it("a missing, forged or other shop's token is refused with 401 and nothing is stored", async () => {
    const { token } = await svc.session("alpha-store");
    for (const t of [undefined, "", "garbage", `${token}x`]) {
      const e = await rejection(
        svc.send("alpha-store", t, { text: "Hi", client_message_id: MSG_1 }),
      );
      expect([e.status, e.code]).toEqual([401, "invalid_session"]);
    }
    const other = await rejection(
      svc.send("bravo-store", token, { text: "Hi", client_message_id: MSG_1 }),
    );
    expect(other.status).toBe(401);
    expect(chat.store.messages).toHaveLength(0);
  });

  it("the shop is never taken from the visitor: a token is bound to the slug's shop", async () => {
    const a = await svc.session("alpha-store");
    const b = await svc.session("bravo-store");
    await svc.send("alpha-store", a.token, { text: "for alpha", client_message_id: MSG_1 });
    await svc.send("bravo-store", b.token, { text: "for bravo", client_message_id: MSG_1 });
    expect(chat.store.messages.map((m) => [m.shop_id, m.text])).toEqual([
      [SHOP_A, "for alpha"],
      [SHOP_B, "for bravo"],
    ]);
  });

  it("over the per shop cap or the per visitor hard limit is 429, and nothing is stored", async () => {
    const { token } = await svc.session("alpha-store");
    shopAllowed = false;
    expect(
      (await rejection(svc.send("alpha-store", token, { text: "Hi", client_message_id: MSG_1 })))
        .status,
    ).toBe(429);
    shopAllowed = true;
    hardAllowed = false;
    expect(
      (await rejection(svc.send("alpha-store", token, { text: "Hi", client_message_id: MSG_2 })))
        .status,
    ).toBe(429);
    expect(chat.store.messages).toHaveLength(0);
  });

  it("does not send to a widget that was switched off after the session was issued", async () => {
    const { token } = await svc.session("alpha-store");
    web.shop(SHOP_A).enabled = false;
    expect(
      (await rejection(svc.send("alpha-store", token, { text: "Hi", client_message_id: MSG_1 })))
        .status,
    ).toBe(404);
  });
});

describe("reading the conversation", () => {
  it("a visitor who has not written sees an empty chat", async () => {
    const { token } = await svc.session("alpha-store");
    expect(await svc.messages("alpha-store", token)).toEqual({ messages: [] });
  });

  it("returns the visitor's own messages and the shop's replies, oldest first, as visitor or shop only", async () => {
    const { token } = await svc.session("alpha-store");
    await svc.send("alpha-store", token, { text: "Salam", client_message_id: MSG_1 });
    const conversationId = chat.store.conversations[0]!.id;
    chat.seedMessage(SHOP_A, conversationId, {
      direction: "out",
      senderType: "merchant",
      text: "Walaikum assalam",
      deliveryStatus: "queued",
    });
    chat.seedMessage(SHOP_A, conversationId, {
      direction: "out",
      senderType: "ai",
      text: "Anything else?",
      deliveryStatus: "queued",
    });
    const { messages } = await svc.messages("alpha-store", token);
    expect(messages.map((m) => [m.from, m.text])).toEqual([
      ["visitor", "Salam"],
      ["shop", "Walaikum assalam"],
      ["shop", "Anything else?"],
    ]);
    expect(Object.keys(messages[0] as object).sort()).toEqual(["created_at", "from", "id", "text"]);
    expect(web.delivered).toEqual([{ shopId: SHOP_A, conversationId }]);
  });

  it("one visitor cannot read another visitor's conversation, nor another shop's", async () => {
    const one = await svc.session("alpha-store");
    const two = await svc.session("alpha-store");
    await svc.send("alpha-store", one.token, {
      text: "private note of one",
      client_message_id: MSG_1,
    });
    expect(JSON.stringify(await svc.messages("alpha-store", two.token))).not.toContain(
      "private note",
    );
    const b = await svc.session("bravo-store");
    expect(JSON.stringify(await svc.messages("bravo-store", b.token))).not.toContain(
      "private note",
    );
    expect((await rejection(svc.messages("bravo-store", one.token))).status).toBe(401);
  });

  it("shows no media, template or empty message to the visitor", async () => {
    const { token } = await svc.session("alpha-store");
    await svc.send("alpha-store", token, { text: "Hi", client_message_id: MSG_1 });
    const conversationId = chat.store.conversations[0]!.id;
    // A reply that is only a file (media, no text) is not shown to the visitor. (A row with neither text nor media cannot exist: the database refuses it.)
    chat.seedMessage(SHOP_A, conversationId, {
      direction: "out",
      senderType: "merchant",
      contentType: "image",
      text: null,
      mediaId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      deliveryStatus: "queued",
    });
    expect((await svc.messages("alpha-store", token)).messages.map((m) => m.text)).toEqual(["Hi"]);
  });
});

describe("the merchant switch", () => {
  const OWNER = "99999999-9999-4999-8999-999999999999";

  it("turns the widget on and off, auditing only real changes", async () => {
    const audits: string[] = [];
    const page = createWebChatPageService({ tx: env.tx, repo: web });
    // the audit trail is written through writeAudit into the environment's transaction; count what it kept
    web.shop(SHOP_OFF).status = "active";
    expect(await page.set(OWNER, { id: SHOP_OFF }, { enabled: true })).toEqual({
      enabled: true,
      slug: "charlie-store",
      can_enable: true,
    });
    await page.set(OWNER, { id: SHOP_OFF }, { enabled: true });
    expect(await page.set(OWNER, { id: SHOP_OFF }, { enabled: false })).toMatchObject({
      enabled: false,
    });
    audits.push(...env.audits.map((a) => a.action));
    expect(audits).toEqual(["web_chat.enable", "web_chat.disable"]);
  });

  it("refuses to turn it on while the shop is not active (409), and says so in can_enable", async () => {
    const page = createWebChatPageService({ tx: env.tx, repo: web });
    web.shop(SHOP_OFF).status = "onboarding";
    expect((await rejection(page.set(OWNER, { id: SHOP_OFF }, { enabled: true }))).status).toBe(
      409,
    );
    expect(await page.get(OWNER, { id: SHOP_OFF })).toMatchObject({
      enabled: false,
      can_enable: false,
    });
    // turning off is always allowed
    web.shop(SHOP_A).status = "suspended";
    expect(await page.set(OWNER, { id: SHOP_A }, { enabled: false })).toMatchObject({
      enabled: false,
    });
  });
});
