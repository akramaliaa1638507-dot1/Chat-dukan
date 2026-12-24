import pino from "pino";
import { beforeEach, describe, expect, it } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { PermanentJobError, RetryLaterError } from "../../jobs/errors.js";
import type { OutboxHandler } from "../../jobs/registry.js";
import { createDeliverHandler, HANDOVER_ALERT, MESSAGE_ALERT } from "./deliver.js";
import type { DeliveryRecord, DeliveryRepo, Recipient } from "./delivery-repo.js";
import { DeliveryError } from "./providers.js";
import type { EmailSender, PushSender } from "./providers.js";

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const N1 = "90000000-0000-4000-8000-000000000001";
const M1 = "m1";
const M2 = "m2";
const T1 = "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]";

class Repo implements DeliveryRepo {
  kind: "message_received" | "template_status" | "handover" = "message_received";
  missing = false;
  recipientsList: Recipient[] = [];
  tokens = new Map<string, string[]>();
  recent = new Set<string>();
  rows: DeliveryRecord[] = [];
  disabled: string[] = [];
  notification() {
    return Promise.resolve(
      this.missing ? null : { id: N1, kind: this.kind, conversation_id: null },
    );
  }
  recipients() {
    return Promise.resolve(this.recipientsList);
  }
  pushTokens(_q: Queryable, _s: string, m: string) {
    return Promise.resolve(this.tokens.get(m) ?? []);
  }
  decided() {
    return Promise.resolve(new Set(this.rows.map((r) => `${r.membershipId}:${r.channel}`)));
  }
  sentRecently(
    _q: Queryable,
    _s: string,
    m: string,
    c: "email" | "push",
    _seconds: number,
    kind: string,
  ) {
    return Promise.resolve(this.recent.has(`${m}:${c}:${kind}`));
  }
  record(_q: Queryable, _s: string, r: DeliveryRecord) {
    if (!this.rows.some((x) => x.membershipId === r.membershipId && x.channel === r.channel))
      this.rows.push(r);
    return Promise.resolve();
  }
  disableToken(_q: Queryable, _s: string, _m: string, token: string) {
    this.disabled.push(token);
    return Promise.resolve();
  }
}

class Email implements EmailSender {
  sent: { to: string; subject: string; text: string }[] = [];
  failWith: DeliveryError | null = null;
  send(to: string, m: { subject: string; text: string }) {
    if (this.failWith) return Promise.reject(this.failWith);
    this.sent.push({ to, ...m });
    return Promise.resolve();
  }
}
class Push implements PushSender {
  sent: { tokens: readonly string[]; title: string; body: string }[] = [];
  failWith: DeliveryError | null = null;
  dead: string[] = [];
  send(
    tokens: readonly string[],
    m: { title: string; body: string; data: Record<string, string> },
  ) {
    if (this.failWith) return Promise.reject(this.failWith);
    this.sent.push({ tokens, title: m.title, body: m.body });
    return Promise.resolve({ invalidTokens: this.dead });
  }
}

let repo: Repo;
let email: Email;
let push: Push;

const person = (id: string, o: Partial<Recipient> = {}): Recipient => ({
  membership_id: id,
  email: `${id}@example.test`,
  email_enabled: true,
  push_enabled: true,
  ...o,
});
const run = (o: { email?: boolean; payload?: Record<string, unknown> } = {}) => {
  const handler: OutboxHandler = createDeliverHandler({
    repo,
    email: o.email === false ? null : email,
    push,
  });
  const ctx = {
    shopId: SHOP,
    inTx: (fn: (q: Queryable) => Promise<unknown>) => fn({} as Queryable),
    signal: new AbortController().signal,
    logger: pino({ level: "silent" }),
    event: {
      id: "e1",
      eventType: "notification.deliver",
      payload: o.payload ?? { notificationId: N1 },
      attempts: 1,
    },
  } as unknown as Parameters<OutboxHandler>[0];
  return handler(ctx);
};

beforeEach(() => {
  repo = new Repo();
  email = new Email();
  push = new Push();
  repo.recipientsList = [person(M1)];
});

describe("deliver", () => {
  it("sends one email and one push to a recipient, records both, and quotes no customer text", async () => {
    repo.tokens.set(M1, [T1]);
    await run();
    expect(email.sent).toHaveLength(1);
    expect(email.sent[0]?.to).toBe("m1@example.test");
    expect(push.sent).toHaveLength(1);
    expect(repo.rows.map((r) => `${r.channel}:${r.status}`).sort()).toEqual([
      "email:sent",
      "push:sent",
    ]);
    expect(JSON.stringify([email.sent, push.sent])).not.toMatch(/order|price|\+92/i);
  });

  it("a repeated job sends nothing twice", async () => {
    repo.tokens.set(M1, [T1]);
    await run();
    await run();
    expect(email.sent).toHaveLength(1);
    expect(push.sent).toHaveLength(1);
  });

  it("respects each person's switches and an empty address", async () => {
    repo.tokens.set(M1, [T1]);
    repo.tokens.set(M2, [T1]);
    repo.recipientsList = [
      person(M1, { email_enabled: false }),
      person(M2, { push_enabled: false, email: null }),
    ];
    await run();
    expect(email.sent).toHaveLength(0);
    expect(push.sent).toHaveLength(1);
    expect(repo.rows).toHaveLength(1);
  });

  it("sends no email without an email service but still sends the push", async () => {
    repo.tokens.set(M1, [T1]);
    await run({ email: false });
    expect(email.sent).toHaveLength(0);
    expect(push.sent).toHaveLength(1);
  });

  it("skips a person inside the quiet time and records why", async () => {
    repo.tokens.set(M1, [T1]);
    repo.recent.add(`${M1}:email:message_received`);
    await run();
    expect(email.sent).toHaveLength(0);
    expect(push.sent).toHaveLength(1);
    expect(repo.rows).toContainEqual({
      notificationId: N1,
      membershipId: M1,
      channel: "email",
      status: "skipped",
      reason: "cooldown",
    });
  });

  it("does nothing for a kind that is not sent outside the app yet, or a notification that is gone", async () => {
    repo.kind = "template_status";
    await run();
    repo.kind = "message_received";
    repo.missing = true;
    await run();
    expect(email.sent).toHaveLength(0);
    expect(repo.rows).toHaveLength(0);
  });

  it("switches off a token Expo says is dead", async () => {
    repo.tokens.set(M1, [T1]);
    push.dead = [T1];
    await run();
    expect(repo.disabled).toEqual([T1]);
  });

  it("a refusal is a final failed row with a short code and no retry", async () => {
    email.failWith = new DeliveryError("rejected", 403);
    await run();
    expect(repo.rows).toContainEqual({
      notificationId: N1,
      membershipId: M1,
      channel: "email",
      status: "failed",
      reason: "rejected_403",
    });
  });

  it("an unavailable provider is retried, and the retry sends only to who was not decided", async () => {
    repo.tokens.set(M1, [T1]);
    email.failWith = new DeliveryError("unavailable", 503);
    await expect(run()).rejects.toBeInstanceOf(RetryLaterError);
    expect(repo.rows.map((r) => r.channel)).toEqual(["push"]);
    email.failWith = null;
    await run();
    expect(push.sent).toHaveLength(1);
    expect(email.sent).toHaveLength(1);
  });

  it("fails for good without a valid notification id", async () => {
    await expect(run({ payload: {} })).rejects.toBeInstanceOf(PermanentJobError);
    await expect(run({ payload: { notificationId: "x" } })).rejects.toBeInstanceOf(
      PermanentJobError,
    );
  });
});

describe("deliver: the hand-over alert (phase 28B-3b)", () => {
  it("sends the hand-over words, not the message words, and quotes no customer text", async () => {
    repo.kind = "handover";
    repo.tokens.set(M1, [T1]);
    await run();
    expect(email.sent[0]).toMatchObject({
      subject: HANDOVER_ALERT.subject,
      text: HANDOVER_ALERT.text,
    });
    expect(push.sent[0]).toMatchObject({
      title: HANDOVER_ALERT.pushTitle,
      body: HANDOVER_ALERT.pushBody,
    });
    expect(HANDOVER_ALERT.subject).not.toBe(MESSAGE_ALERT.subject);
    expect(JSON.stringify([email.sent, push.sent])).not.toMatch(/order|price|\+92/i);
  });
  it("a message alert sent a moment ago does not hold back the hand-over alert (the quiet time is per kind)", async () => {
    repo.kind = "handover";
    repo.tokens.set(M1, [T1]);
    repo.recent.add(`${M1}:email:message_received`);
    repo.recent.add(`${M1}:push:message_received`);
    await run();
    expect(email.sent).toHaveLength(1);
    expect(push.sent).toHaveLength(1);
  });
  it("but a hand-over alert sent a moment ago does hold back the next one (a flood stays a flood of one)", async () => {
    repo.kind = "handover";
    repo.tokens.set(M1, [T1]);
    repo.recent.add(`${M1}:email:handover`);
    await run();
    expect(email.sent).toHaveLength(0);
    expect(repo.rows).toContainEqual({
      notificationId: N1,
      membershipId: M1,
      channel: "email",
      status: "skipped",
      reason: "cooldown",
    });
  });
});
