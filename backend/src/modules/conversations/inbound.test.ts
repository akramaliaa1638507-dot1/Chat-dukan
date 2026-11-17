import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_POLICIES } from "../../ratelimit/policy.js";
import type { Policy } from "../../ratelimit/limiter.js";
import { FakeChat } from "../../test-support/fake-chat.js";
import { FakePrivacyEnv } from "../../test-support/fake-privacy.js";
import { DuplicateIdentityError } from "./repo.js";
import { cleanText, createInboundService, inboundLimitKey, InboundError } from "./inbound.js";
import type { InboundInput } from "./inbound.js";

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const EVENT = "00000000-0000-4000-8000-0000000000e1";

let env: FakePrivacyEnv;
let chat: FakeChat;
let softAllowed: boolean;
let hardAllowed: boolean;
const calls: string[] = [];
let svc: ReturnType<typeof createInboundService>;

const limiter = {
  check: (policy: Policy) => {
    calls.push(policy.name);
    return Promise.resolve({
      allowed:
        policy.name === DEFAULT_POLICIES.customerInboundHard.name ? hardAllowed : softAllowed,
    });
  },
};

const msg = (over: Partial<InboundInput> = {}): InboundInput => ({
  channelKey: "whatsapp",
  externalId: "923001234567",
  externalMessageId: "wamid.1",
  contentType: "text",
  text: "Salam, price of the blue kurta?",
  handle: "Ayesha",
  phone: "+923001234567",
  ...over,
});

beforeEach(() => {
  env = new FakePrivacyEnv();
  chat = new FakeChat(env);
  softAllowed = true;
  hardAllowed = true;
  calls.length = 0;
  svc = createInboundService({
    tx: env.tx,
    conversations: chat.conversationsRepo,
    customers: chat.customersRepo,
    limiter,
    policies: {
      soft: DEFAULT_POLICIES.customerInbound,
      hard: DEFAULT_POLICIES.customerInboundHard,
    },
  });
});

describe("a new person writes", () => {
  it("creates the customer, the identity, the one conversation and the message in one go", async () => {
    const r = await svc.recordInbound(SHOP, msg());
    if (r.status !== "stored") throw new Error("expected stored");
    expect(r.newCustomer).toBe(true);
    expect(r.newConversation).toBe(true);
    expect(r.aiAllowed).toBe(true);
    expect(chat.store.customers).toHaveLength(1);
    expect(chat.store.customers[0]).toMatchObject({
      display_name: "Ayesha",
      phone_e164: "+923001234567",
      source: "channel",
    });
    expect(chat.store.identities).toHaveLength(1);
    expect(chat.store.conversations[0]).toMatchObject({
      unread_count: 1,
      status: "open",
      ai_mode: "on",
    });
    expect(chat.store.messages[0]).toMatchObject({
      direction: "in",
      sender_type: "customer",
      delivery_status: "received",
      throttled: false,
    });
    expect(env.contexts.at(-1)).toEqual({ kind: "job", userId: null, shopId: SHOP });
  });

  it("a second message goes to the SAME conversation", async () => {
    await svc.recordInbound(SHOP, msg());
    const r = await svc.recordInbound(
      SHOP,
      msg({ externalMessageId: "wamid.2", text: "and the red one?" }),
    );
    if (r.status !== "stored") throw new Error("expected stored");
    expect(r.newCustomer).toBe(false);
    expect(r.newConversation).toBe(false);
    expect(chat.store.conversations).toHaveLength(1);
    expect(chat.store.conversations[0]?.unread_count).toBe(2);
  });

  it("a number the merchant already typed in joins that customer instead of creating a second one", async () => {
    chat.seedCustomer(SHOP, "00000000-0000-4000-8000-0000000000c1", {
      display_name: "Ayesha (typed in)",
      phone_e164: "+923001234567",
    });
    const r = await svc.recordInbound(SHOP, msg());
    if (r.status !== "stored") throw new Error("expected stored");
    expect(r.customerId).toBe("00000000-0000-4000-8000-0000000000c1");
    expect(r.newCustomer).toBe(false);
    expect(chat.store.customers).toHaveLength(1);
  });

  it("the same number in another shop is another customer", async () => {
    await svc.recordInbound(SHOP, msg());
    await svc.recordInbound(OTHER, msg());
    expect(chat.store.customers.map((c) => c.shop_id).sort()).toEqual([SHOP, OTHER].sort());
  });

  it("a channel without a proven phone number creates a customer from the handle alone", async () => {
    const { phone: _phone, ...noPhone } = msg({
      channelKey: "web_chat",
      externalId: "visitor-77",
      handle: undefined,
    });
    const r = await svc.recordInbound(SHOP, noPhone);
    expect(r.status).toBe("stored");
    expect(chat.store.customers[0]).toMatchObject({ display_name: null, phone_e164: null });
  });
});

describe("a repeated message", () => {
  it("is a duplicate: nothing is stored twice and the unread count does not move", async () => {
    await svc.recordInbound(SHOP, msg());
    const again = await svc.recordInbound(SHOP, msg());
    expect(again.status).toBe("duplicate");
    if (again.status === "duplicate") expect(again.aiAllowed).toBe(false);
    expect(chat.store.messages).toHaveLength(1);
    expect(chat.store.conversations[0]?.unread_count).toBe(1);
  });

  it("the same external id in two different conversations is two messages", async () => {
    await svc.recordInbound(SHOP, msg());
    await svc.recordInbound(SHOP, msg({ externalId: "923009999999", phone: "+923009999999" }));
    expect(chat.store.messages).toHaveLength(2);
  });
});

describe("limits", () => {
  it("over the hard limit nothing is stored and no database work is done", async () => {
    hardAllowed = false;
    const r = await svc.recordInbound(SHOP, msg());
    expect(r).toEqual({ status: "dropped", reason: "rate_limited" });
    expect(chat.store.messages).toHaveLength(0);
    expect(env.contexts).toHaveLength(0);
  });

  it("over the soft limit the message is stored but must not start the AI", async () => {
    softAllowed = false;
    const r = await svc.recordInbound(SHOP, msg());
    if (r.status !== "stored") throw new Error("expected stored");
    expect(r.throttled).toBe(true);
    expect(r.aiAllowed).toBe(false);
    expect(chat.store.messages[0]?.throttled).toBe(true);
  });

  it("a conversation with the AI paused or handled by a human never allows an AI run", async () => {
    await svc.recordInbound(SHOP, msg());
    chat.store.conversations[0]!.ai_mode = "human";
    const r = await svc.recordInbound(SHOP, msg({ externalMessageId: "wamid.2" }));
    if (r.status !== "stored") throw new Error("expected stored");
    expect(r.aiAllowed).toBe(false);
  });

  it("the limiter key is one hash per shop, channel and person and holds no phone number", () => {
    const a = inboundLimitKey(SHOP, "whatsapp", "923001234567");
    expect(a).toBe(inboundLimitKey(SHOP, "whatsapp", "923001234567"));
    expect(a).not.toBe(inboundLimitKey(OTHER, "whatsapp", "923001234567"));
    expect(a).not.toContain("923001234567");
    expect(a.startsWith("customer:")).toBe(true);
  });
});

describe("a closed conversation", () => {
  it("is re-opened by a new message", async () => {
    await svc.recordInbound(SHOP, msg());
    chat.store.conversations[0]!.status = "closed";
    chat.store.conversations[0]!.closed_at = "2026-11-13T10:00:00.000Z";
    await svc.recordInbound(SHOP, msg({ externalMessageId: "wamid.2" }));
    expect(chat.store.conversations[0]).toMatchObject({ status: "open", closed_at: null });
  });
});

describe("media", () => {
  it("stores the metadata row and points the message at it", async () => {
    const r = await svc.recordInbound(SHOP, {
      channelKey: "whatsapp",
      externalId: "923001234567",
      externalMessageId: "wamid.v1",
      contentType: "audio",
      media: {
        kind: "audio",
        mime: "audio/ogg",
        sizeBytes: 20_000,
        storagePath: `${SHOP}/voice/1.ogg`,
        transcript: "do kilo chawal",
      },
    });
    expect(r.status).toBe("stored");
    expect(chat.store.media).toHaveLength(1);
    expect(chat.store.media[0]).toMatchObject({
      file_state: "stored",
      transcript: "do kilo chawal",
    });
    expect(chat.store.messages[0]).toMatchObject({ text: null, content_type: "audio" });
    expect(chat.store.messages[0]?.media?.kind).toBe("audio");
  });
});

describe("the provider event", () => {
  it("is linked to the customer in the same transaction", async () => {
    chat.seedWebhookEvent(SHOP, EVENT);
    const r = await svc.recordInbound(SHOP, msg({ webhookEventId: EVENT }));
    if (r.status !== "stored") throw new Error("expected stored");
    expect(chat.store.webhookEvents[0]?.customer_id).toBe(r.customerId);
  });

  it("an event of another shop cannot be linked: the whole message is rolled back", async () => {
    chat.seedWebhookEvent(OTHER, EVENT);
    await expect(svc.recordInbound(SHOP, msg({ webhookEventId: EVENT }))).rejects.toMatchObject({
      code: "webhook_event_not_linkable",
    });
    expect(chat.store.messages).toHaveLength(0);
    expect(chat.store.customers).toHaveLength(0);
    expect(chat.store.webhookEvents[0]?.customer_id).toBeNull();
  });
});

describe("two requests for the same new person", () => {
  it("the loser of the race hits the unique index, repeats the transaction and then finds what the winner stored", async () => {
    // In PostgreSQL the winner's rows are committed, so the repeated transaction finds them. The fake cannot commit from inside
    // another transaction, so this test checks the repeat itself: one refusal by the unique index, then success, nothing doubled.
    const repo = chat.conversationsRepo;
    let refused = 0;
    const racing = {
      ...repo,
      insertIdentity: (...a: Parameters<typeof repo.insertIdentity>) => {
        if (refused === 0) {
          refused += 1;
          return Promise.reject(new DuplicateIdentityError());
        }
        return repo.insertIdentity(...a);
      },
    };
    const s = createInboundService({
      tx: env.tx,
      conversations: racing,
      customers: chat.customersRepo,
      limiter,
      policies: {
        soft: DEFAULT_POLICIES.customerInbound,
        hard: DEFAULT_POLICIES.customerInboundHard,
      },
    });
    const r = await s.recordInbound(SHOP, msg());
    expect(r.status).toBe("stored");
    expect(refused).toBe(1);
    expect(chat.store.customers).toHaveLength(1);
    expect(chat.store.identities).toHaveLength(1);
    expect(chat.store.messages).toHaveLength(1);
  });

  it("gives up after three attempts instead of looping forever", async () => {
    const repo = chat.conversationsRepo;
    const racing = { ...repo, insertIdentity: () => Promise.reject(new DuplicateIdentityError()) };
    const s = createInboundService({
      tx: env.tx,
      conversations: racing,
      customers: chat.customersRepo,
      limiter,
      policies: {
        soft: DEFAULT_POLICIES.customerInbound,
        hard: DEFAULT_POLICIES.customerInboundHard,
      },
    });
    await expect(s.recordInbound(SHOP, msg())).rejects.toBeInstanceOf(DuplicateIdentityError);
  });
});

describe("what an adapter may hand over", () => {
  it("refuses a bad channel key, an empty message, a bad phone and an oversized file", async () => {
    await expect(svc.recordInbound(SHOP, msg({ channelKey: "WhatsApp!" }))).rejects.toBeInstanceOf(
      InboundError,
    );
    await expect(svc.recordInbound(SHOP, msg({ text: "   \u0000 " }))).rejects.toBeInstanceOf(
      InboundError,
    );
    await expect(svc.recordInbound(SHOP, msg({ phone: "0300" }))).rejects.toBeInstanceOf(
      InboundError,
    );
    await expect(
      svc.recordInbound(
        SHOP,
        msg({
          media: {
            kind: "image",
            mime: "image/jpeg",
            sizeBytes: 500_000_000,
            storagePath: `${SHOP}/x.jpg`,
          },
        }),
      ),
    ).rejects.toBeInstanceOf(InboundError);
    expect(chat.store.messages).toHaveLength(0);
  });

  it("removes characters PostgreSQL cannot store and caps the length", () => {
    expect(cleanText("a\u0000b\u0007c\nd")).toBe("abc\nd");
    expect(cleanText("x".repeat(5000))).toHaveLength(4096);
  });

  it("customer text is stored as written, never interpreted", async () => {
    const hostile = "<script>alert(1)</script> '); drop table messages; --";
    await svc.recordInbound(SHOP, msg({ text: hostile }));
    expect(chat.store.messages[0]?.text).toBe(hostile);
  });
});
