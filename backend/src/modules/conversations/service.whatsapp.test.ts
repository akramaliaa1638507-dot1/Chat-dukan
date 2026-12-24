import { beforeEach, describe, expect, it } from "vitest";
import type { OutboxEventInput } from "../../jobs/outbox.js";
import { FakeChat } from "../../test-support/fake-chat.js";
import { FakePrivacyEnv } from "../../test-support/fake-privacy.js";
import { FakeTemplates } from "../../test-support/fake-whatsapp-templates.js";
import { createConversationsService } from "./service.js";

// Phase 22C: a merchant reply in a WhatsApp conversation is written to the outbox in the same transaction as the message.
const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER = "11111111-1111-4111-8111-111111111111";
const CUSTOMER = "00000000-0000-4000-8000-0000000000c1";
const WA_CONV = "00000000-0000-4000-8000-0000000000d1";
const WEB_CONV = "00000000-0000-4000-8000-0000000000d2";
const KEY = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const manager = { id: SHOP, canAssign: true };

let env: FakePrivacyEnv;
let chat: FakeChat;
let events: OutboxEventInput[];
let failEnqueue: boolean;
let templates: FakeTemplates;
const ACCOUNT = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";

const make = (withOutbox: boolean) =>
  createConversationsService({
    tx: env.tx,
    repo: chat.conversationsRepo,
    templates,
    ...(withOutbox
      ? {
          outbox: {
            enqueue: (_q, input) => {
              if (failEnqueue) return Promise.reject(new Error("outbox down"));
              events.push(input);
              return Promise.resolve({ id: "ev", inserted: true });
            },
          },
        }
      : {}),
  });

beforeEach(() => {
  env = new FakePrivacyEnv();
  chat = new FakeChat(env);
  events = [];
  failEnqueue = false;
  templates = new FakeTemplates(env);
  chat.seedCustomer(SHOP, CUSTOMER, { display_name: "Ayesha", phone_e164: "+923001234567" });
  chat.seedConversation(SHOP, WA_CONV, CUSTOMER, {
    channel_key: "whatsapp",
    identityId: "00000000-0000-4000-8000-0000000000e1",
    externalId: "923001234567",
    integrationAccountId: ACCOUNT,
  });
  chat.seedConversation(SHOP, WEB_CONV, CUSTOMER, {
    channel_key: "web_chat",
    identityId: "00000000-0000-4000-8000-0000000000e2",
    externalId: "visitor-1",
  });
  chat.seedMembership(SHOP, USER);
});

describe("reply in a WhatsApp conversation", () => {
  it("writes ONE send event with the message id only, in the same transaction", async () => {
    const r = await make(true).send(USER, manager, WA_CONV, {
      text: "Your order is ready",
      idempotency_key: KEY(1),
    });
    expect(r.message.delivery_status).toBe("queued");
    expect(events).toEqual([
      {
        shopId: SHOP,
        eventType: "whatsapp.send",
        idempotencyKey: `whatsapp.send:${r.message.id}`,
        aggregateType: "message",
        aggregateId: r.message.id,
        threadKey: `conv:${WA_CONV}`,
        payload: { messageId: r.message.id },
      },
    ]);
    expect(JSON.stringify(events)).not.toContain("Your order is ready");
  });

  it("a repeat of the same request writes no second event", async () => {
    const svc = make(true);
    await svc.send(USER, manager, WA_CONV, { text: "one", idempotency_key: KEY(1) });
    const again = await svc.send(USER, manager, WA_CONV, { text: "one", idempotency_key: KEY(1) });
    expect(again.replayed).toBe(true);
    expect(events).toHaveLength(1);
  });

  it("a reply on the website chat writes no event (the visitor reads it on the page)", async () => {
    await make(true).send(USER, manager, WEB_CONV, { text: "hello", idempotency_key: KEY(2) });
    expect(events).toHaveLength(0);
  });

  it("without an outbox the reply is stored and stays queued", async () => {
    const r = await make(false).send(USER, manager, WA_CONV, {
      text: "hi",
      idempotency_key: KEY(3),
    });
    expect(r.message.delivery_status).toBe("queued");
    expect(events).toHaveLength(0);
  });

  it("if the event cannot be written the reply fails (no message without its event)", async () => {
    failEnqueue = true;
    await expect(
      make(true).send(USER, manager, WA_CONV, { text: "hi", idempotency_key: KEY(4) }),
    ).rejects.toThrow("outbox down");
  });
});

describe("template reply (phase 22D)", () => {
  const send = (templateId: string, params: string[], key: number, conv = WA_CONV) =>
    make(true).sendTemplate(USER, manager, conv, {
      template_id: templateId,
      params,
      idempotency_key: KEY(key),
    });
  const refusal = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return e as { status?: number; code?: string };
    }
    throw new Error("expected a refusal");
  };

  it("stores the filled text as a template message and writes the same send event", async () => {
    const t = templates.seed(SHOP, ACCOUNT, {
      body: "Hello {{1}}, order {{2}} is ready",
      status: "approved",
    });
    const r = await send(t.id, ["Ayesha", "A-17"], 10);
    expect(r.message).toMatchObject({
      content_type: "template",
      text: "Hello Ayesha, order A-17 is ready",
      delivery_status: "queued",
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      eventType: "whatsapp.send",
      payload: { messageId: r.message.id },
    });
    expect(JSON.stringify(events)).not.toContain("Ayesha");
  });

  it("refuses a template that is not approved, belongs to another number, or does not exist, and writes nothing", async () => {
    const pending = templates.seed(SHOP, ACCOUNT, { status: "pending" });
    const other = templates.seed(SHOP, "a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2", {
      status: "approved",
    });
    expect((await refusal(send(pending.id, ["x"], 11))).code).toBe(
      "whatsapp_template_not_approved",
    );
    expect((await refusal(send(other.id, ["x"], 12))).code).toBe("whatsapp_template_other_number");
    expect((await refusal(send("70000000-0000-4000-8000-0000000000ff", ["x"], 13))).code).toBe(
      "whatsapp_template_not_found",
    );
    expect(events).toHaveLength(0);
  });

  it("refuses the wrong number of values and a conversation that is not on WhatsApp", async () => {
    const t = templates.seed(SHOP, ACCOUNT, { body: "Hello {{1}}", status: "approved" });
    expect((await refusal(send(t.id, [], 14))).status).toBe(422);
    expect((await refusal(send(t.id, ["a", "b"], 15))).status).toBe(422);
    expect((await refusal(send(t.id, ["a"], 16, WEB_CONV))).code).toBe(
      "whatsapp_template_wrong_channel",
    );
    expect(events).toHaveLength(0);
  });

  it("a repeat of the same request writes no second event", async () => {
    const t = templates.seed(SHOP, ACCOUNT, { body: "Hello {{1}}", status: "approved" });
    await send(t.id, ["Ayesha"], 17);
    const again = await send(t.id, ["Ayesha"], 17);
    expect(again.replayed).toBe(true);
    expect(events).toHaveLength(1);
  });
});
