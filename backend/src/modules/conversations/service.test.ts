import { beforeEach, describe, expect, it } from "vitest";
import { HttpError } from "../../problem.js";
import { FakeChat } from "../../test-support/fake-chat.js";
import { FakePrivacyEnv } from "../../test-support/fake-privacy.js";
import { createConversationsService } from "./service.js";

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER = "11111111-1111-4111-8111-111111111111";
const COLLEAGUE = "22222222-2222-4222-8222-222222222222";
const CUSTOMER = "00000000-0000-4000-8000-0000000000c1";
const CONV = "00000000-0000-4000-8000-0000000000d1";
const KEY = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const manager = { id: SHOP, canAssign: true };
const staff = { id: SHOP, canAssign: false };

let env: FakePrivacyEnv;
let chat: FakeChat;
let svc: ReturnType<typeof createConversationsService>;
let myMembership: string;
let colleagueMembership: string;

const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof HttpError ? e.code : String(e);
  }
};

beforeEach(() => {
  env = new FakePrivacyEnv();
  chat = new FakeChat(env);
  svc = createConversationsService({ tx: env.tx, repo: chat.conversationsRepo });
  chat.seedCustomer(SHOP, CUSTOMER, { display_name: "Ayesha", phone_e164: "+923001234567" });
  chat.seedConversation(SHOP, CONV, CUSTOMER);
  myMembership = chat.seedMembership(SHOP, USER);
  colleagueMembership = chat.seedMembership(SHOP, COLLEAGUE);
});

describe("inbox", () => {
  it("lists the newest conversation first with the customer and the last message", async () => {
    const second = "00000000-0000-4000-8000-0000000000d2";
    chat.seedCustomer(SHOP, "00000000-0000-4000-8000-0000000000c2", { display_name: "Bilal" });
    chat.seedConversation(SHOP, second, "00000000-0000-4000-8000-0000000000c2");
    chat.seedMessage(SHOP, CONV, { text: "first" });
    chat.seedMessage(SHOP, second, { text: "second" });
    const page = await svc.list(USER, manager, { limit: 30, offset: 0 });
    expect(page.conversations.map((c) => c.customer_name)).toEqual(["Bilal", "Ayesha"]);
    expect(page.conversations[0]?.last_message?.preview).toBe("second");
    expect(page.conversations[0]?.unread_count).toBe(1);
  });

  it("filters by status, unread and unassigned, and never shows another shop's conversation", async () => {
    chat.seedCustomer(OTHER, "00000000-0000-4000-8000-0000000000c9", { display_name: "Elsewhere" });
    chat.seedConversation(
      OTHER,
      "00000000-0000-4000-8000-0000000000d9",
      "00000000-0000-4000-8000-0000000000c9",
    );
    chat.seedMessage(SHOP, CONV);
    expect((await svc.list(USER, manager, { unread: true, limit: 30, offset: 0 })).total).toBe(1);
    expect((await svc.list(USER, manager, { status: "closed", limit: 30, offset: 0 })).total).toBe(
      0,
    );
    expect((await svc.list(USER, manager, { unassigned: true, limit: 30, offset: 0 })).total).toBe(
      1,
    );
    expect(JSON.stringify(await svc.list(USER, manager, { limit: 30, offset: 0 }))).not.toContain(
      "Elsewhere",
    );
  });

  it("a conversation of another shop is a 404", async () => {
    chat.seedCustomer(OTHER, "00000000-0000-4000-8000-0000000000c9");
    chat.seedConversation(
      OTHER,
      "00000000-0000-4000-8000-0000000000d9",
      "00000000-0000-4000-8000-0000000000c9",
    );
    expect(await code(svc.get(USER, manager, "00000000-0000-4000-8000-0000000000d9"))).toBe(
      "conversation_not_found",
    );
  });

  it("marking read zeroes the unread count", async () => {
    chat.seedMessage(SHOP, CONV);
    chat.seedMessage(SHOP, CONV);
    expect((await svc.get(USER, manager, CONV)).unread_count).toBe(2);
    expect((await svc.markRead(USER, manager, CONV)).unread_count).toBe(0);
  });
});

describe("messages", () => {
  it("pages newest first and hands out the id for older ones", async () => {
    for (let i = 1; i <= 5; i++) chat.seedMessage(SHOP, CONV, { text: `m${i}` });
    const first = await svc.messages(USER, manager, CONV, { limit: 2 });
    expect(first.messages.map((m) => m.text)).toEqual(["m5", "m4"]);
    expect(first.next_before).not.toBeNull();
    const second = await svc.messages(USER, manager, CONV, {
      limit: 2,
      before: first.next_before as string,
    });
    expect(second.messages.map((m) => m.text)).toEqual(["m3", "m2"]);
    const third = await svc.messages(USER, manager, CONV, {
      limit: 2,
      before: second.next_before as string,
    });
    expect(third.messages.map((m) => m.text)).toEqual(["m1"]);
    expect(third.next_before).toBeNull();
  });

  it("an unknown cursor is a validation error", async () => {
    expect(
      await code(
        svc.messages(USER, manager, CONV, {
          limit: 2,
          before: "00000000-0000-4000-8000-0000000000ee",
        }),
      ),
    ).toBe("validation_error");
  });
});

describe("a member's reply", () => {
  it("is stored queued, records the member, steps the AI back, marks the thread read and re-opens it", async () => {
    chat.seedMessage(SHOP, CONV);
    await svc.update(USER, manager, CONV, { status: "pending_merchant" });
    const r = await svc.send(USER, manager, CONV, {
      text: "Salam, it is ready",
      idempotency_key: KEY(1),
    });
    expect(r.replayed).toBe(false);
    expect(r.message.delivery_status).toBe("queued");
    expect(r.message.direction).toBe("out");
    expect(r.message.sender_type).toBe("merchant");
    const c = await svc.get(USER, manager, CONV);
    expect(c.ai_mode).toBe("human");
    expect(c.unread_count).toBe(0);
    expect(c.status).toBe("open");
    expect(chat.store.messages.at(-1)?.sender_membership_id).toBe(myMembership);
  });

  it("the same idempotency key stores ONE message and answers the same one", async () => {
    const a = await svc.send(USER, manager, CONV, { text: "one", idempotency_key: KEY(1) });
    const b = await svc.send(USER, manager, CONV, { text: "one", idempotency_key: KEY(1) });
    expect(b.replayed).toBe(true);
    expect(b.message.id).toBe(a.message.id);
    expect(chat.store.messages.length).toBe(1);
  });

  it("a conversation of another shop cannot be answered", async () => {
    chat.seedCustomer(OTHER, "00000000-0000-4000-8000-0000000000c9");
    chat.seedConversation(
      OTHER,
      "00000000-0000-4000-8000-0000000000d9",
      "00000000-0000-4000-8000-0000000000c9",
    );
    expect(
      await code(
        svc.send(USER, manager, "00000000-0000-4000-8000-0000000000d9", {
          text: "hi",
          idempotency_key: KEY(2),
        }),
      ),
    ).toBe("conversation_not_found");
    expect(chat.store.messages.length).toBe(0);
  });
});

describe("changing a conversation", () => {
  it("changes status and AI mode with one audit row that holds no message text", async () => {
    chat.seedMessage(SHOP, CONV, { text: "my secret address is 12 Lake Road" });
    const c = await svc.update(USER, staff, CONV, { status: "closed", ai_mode: "paused" });
    expect(c.status).toBe("closed");
    expect(c.ai_mode).toBe("paused");
    expect(env.audits.map((a) => a.action)).toEqual(["conversation.update"]);
    expect(JSON.stringify(env.audits)).not.toContain("Lake Road");
  });

  it("a change that changes nothing writes no audit row", async () => {
    await svc.update(USER, staff, CONV, { status: "open" });
    expect(env.audits).toEqual([]);
  });

  it("staff may take a conversation for themselves and hand back their own, but not give it to a colleague", async () => {
    expect(
      (await svc.update(USER, staff, CONV, { assigned_membership_id: "me" }))
        .assigned_membership_id,
    ).toBe(myMembership);
    expect(
      await code(svc.update(USER, staff, CONV, { assigned_membership_id: colleagueMembership })),
    ).toBe("forbidden");
    expect(
      (await svc.update(USER, staff, CONV, { assigned_membership_id: null }))
        .assigned_membership_id,
    ).toBeNull();
  });

  it("a manager may assign to a colleague, but only to an active member who may read conversations", async () => {
    expect(
      (await svc.update(USER, manager, CONV, { assigned_membership_id: colleagueMembership }))
        .assigned_membership_id,
    ).toBe(colleagueMembership);
    const nobody = chat.seedMembership(SHOP, "33333333-3333-4333-8333-333333333333", {
      can_read: false,
    });
    expect(await code(svc.update(USER, manager, CONV, { assigned_membership_id: nobody }))).toBe(
      "assignee_not_allowed",
    );
    expect(
      await code(
        svc.update(USER, manager, CONV, {
          assigned_membership_id: "99999999-9999-4999-8999-999999999999",
        }),
      ),
    ).toBe("assignee_not_allowed");
  });

  it("staff cannot take a conversation away from a colleague", async () => {
    await svc.update(USER, manager, CONV, { assigned_membership_id: colleagueMembership });
    expect(await code(svc.update(USER, staff, CONV, { assigned_membership_id: null }))).toBe(
      "forbidden",
    );
  });
});
