import { pino } from "pino";
import { beforeEach, describe, expect, it } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { PermanentJobError, RetryLaterError } from "../../jobs/errors.js";
import type { OutboxHandler } from "../../jobs/registry.js";
import { FakeCredentials, FakeGraph } from "../../test-support/fake-whatsapp-connection.js";
import { GraphError } from "../whatsapp-connection/graph.js";
import type { SendJob, SendRepo } from "./send-repo.js";
import { createWhatsAppSendHandler } from "./send.js";

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MSG = "10000000-0000-4000-8000-000000000001";
const ACCOUNT = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const NOW = new Date("2026-11-17T10:00:00.000Z");

const baseJob = (): SendJob => ({
  direction: "out",
  channel_key: "whatsapp",
  content_type: "text",
  text: "Your order is ready",
  delivery_status: "queued",
  external_message_id: null,
  last_inbound_at: "2026-11-17T08:00:00.000Z",
  recipient: "923001234567",
  integration_account_id: ACCOUNT,
  phone_number_id: "5550001",
  account_status: "connected",
  template_name: null,
  template_language: null,
  template_status: null,
  template_params: null,
});

class FakeSendRepo implements SendRepo {
  job: SendJob | null = baseJob();
  sentWith: string | null = null;
  failedWith: string | null = null;
  load(): Promise<SendJob | null> {
    return Promise.resolve(this.job);
  }
  markSent(_q: Queryable, _s: string, _m: string, externalId: string): Promise<boolean> {
    this.sentWith = externalId;
    return Promise.resolve(true);
  }
  markFailed(_q: Queryable, _s: string, _m: string, reason: string): Promise<boolean> {
    this.failedWith = reason;
    return Promise.resolve(true);
  }
  applyStatus(): Promise<boolean> {
    return Promise.resolve(false);
  }
}

let repo: FakeSendRepo;
let graph: FakeGraph;
let creds: FakeCredentials;
let tokenOf: string | null;

const run = (payload: Record<string, unknown> = { messageId: MSG }) => {
  creds.get = () => Promise.resolve(tokenOf);
  const handler: OutboxHandler = createWhatsAppSendHandler({
    repo,
    graph,
    credentials: creds,
    now: () => NOW,
  });
  const ctx = {
    shopId: SHOP,
    inTx: (fn: (q: Queryable) => Promise<unknown>) => fn({} as Queryable),
    signal: new AbortController().signal,
    logger: pino({ level: "silent" }),
    event: { id: "e1", eventType: "whatsapp.send", payload, attempts: 1 },
  } as unknown as Parameters<OutboxHandler>[0];
  return handler(ctx);
};

beforeEach(() => {
  repo = new FakeSendRepo();
  graph = new FakeGraph();
  creds = new FakeCredentials();
  tokenOf = "tok-business";
});

describe("whatsapp send handler", () => {
  it("sends the text to the customer from the shop's number and marks the message sent with Meta's id", async () => {
    await run();
    expect(graph.sent).toEqual([
      {
        token: "tok-business",
        phoneNumberId: "5550001",
        to: "923001234567",
        text: "Your order is ready",
      },
    ]);
    expect(repo.sentWith).toBe("wamid.OUT1");
    expect(repo.failedWith).toBeNull();
  });

  it("fails the message for good, without calling Meta, when more than 24 hours passed since the customer wrote", async () => {
    repo.job = { ...baseJob(), last_inbound_at: "2026-11-16T09:59:59.000Z" };
    await run();
    expect(repo.failedWith).toBe("window_closed");
    expect(graph.calls).toHaveLength(0);
  });

  it("the window is open just inside 24 hours", async () => {
    repo.job = { ...baseJob(), last_inbound_at: "2026-11-16T10:00:01.000Z" };
    await run();
    expect(repo.sentWith).not.toBeNull();
  });

  it("fails for good when there is no active number, no token, or the content is not text", async () => {
    for (const [patch, reason] of [
      [{ account_status: "error" }, "not_connected"],
      [{ account_status: "disabled" }, "not_connected"],
      [{ integration_account_id: null }, "not_connected"],
      [{ phone_number_id: null }, "not_connected"],
      [{ content_type: "image", text: null }, "unsupported_content"],
      [{ text: null }, "unsupported_content"],
    ] as const) {
      repo.job = { ...baseJob(), ...patch };
      repo.failedWith = null;
      await run();
      expect(repo.failedWith, JSON.stringify(patch)).toBe(reason);
    }
    repo.job = baseJob();
    repo.failedWith = null;
    tokenOf = null;
    await run();
    expect(repo.failedWith).toBe("no_credential");
    expect(graph.calls).toHaveLength(0);
  });

  it("Meta saying no is a final failure, and the message is not left queued", async () => {
    graph.failSend = new GraphError("rejected", 400);
    await run();
    expect(repo.failedWith).toBe("rejected");
    expect(repo.sentWith).toBeNull();
  });

  it("Meta not reachable (or too busy) asks the job to be tried again and changes nothing", async () => {
    graph.failSend = new GraphError("unavailable", 503);
    await expect(run()).rejects.toBeInstanceOf(RetryLaterError);
    graph.failSend = new Error("socket");
    await expect(run()).rejects.toBeInstanceOf(RetryLaterError);
    expect(repo.failedWith).toBeNull();
    expect(repo.sentWith).toBeNull();
  });

  it("leaves a message alone that is no longer queued or already has Meta's id (a repeat of the event)", async () => {
    for (const patch of [
      { delivery_status: "sent" },
      { delivery_status: "failed" },
      { external_message_id: "wamid.OLD" },
    ]) {
      repo.job = { ...baseJob(), ...patch };
      await run();
    }
    expect(graph.calls).toHaveLength(0);
    expect(repo.sentWith).toBeNull();
    expect(repo.failedWith).toBeNull();
  });

  it("does nothing for a message that does not exist, and refuses an event that is not for an outgoing WhatsApp message", async () => {
    repo.job = null;
    await run();
    expect(graph.calls).toHaveLength(0);
    for (const patch of [{ channel_key: "web_chat" }, { direction: "in" as const }]) {
      repo.job = { ...baseJob(), ...patch };
      await expect(run()).rejects.toBeInstanceOf(PermanentJobError);
    }
    await expect(run({})).rejects.toBeInstanceOf(PermanentJobError);
    await expect(run({ messageId: 5 })).rejects.toBeInstanceOf(PermanentJobError);
  });

  it("sends an approved template even when the window is closed, with its values", async () => {
    repo.job = {
      ...baseJob(),
      content_type: "template",
      text: "Hi Ayesha",
      last_inbound_at: "2026-01-01T00:00:00.000Z",
      template_name: "order_ready",
      template_language: "en",
      template_status: "approved",
      template_params: ["Ayesha"],
    };
    await run();
    expect(graph.sentTemplates).toEqual([
      {
        token: "tok-business",
        phoneNumberId: "5550001",
        to: "923001234567",
        name: "order_ready",
        language: "en",
        params: ["Ayesha"],
      },
    ]);
    expect(graph.sent).toHaveLength(0);
    expect(repo.sentWith).toBe("wamid.TPL1");
  });

  it("fails a template that is no longer approved, or whose row is incomplete, without calling Meta", async () => {
    const t = {
      ...baseJob(),
      content_type: "template",
      text: "Hi",
      template_name: "order_ready",
      template_language: "en",
      template_params: [] as string[],
    };
    repo.job = { ...t, template_status: "paused" };
    await run();
    expect(repo.failedWith).toBe("template_not_approved");
    repo.failedWith = null;
    repo.job = { ...t, template_status: "approved", template_name: null };
    await run();
    expect(repo.failedWith).toBe("unsupported_content");
    expect(graph.calls).toHaveLength(0);
  });

  it("never puts the token in a failure", async () => {
    graph.failSend = new GraphError("unavailable", 503);
    try {
      await run();
    } catch (e) {
      expect(String(e)).not.toContain("tok-business");
    }
  });
});
