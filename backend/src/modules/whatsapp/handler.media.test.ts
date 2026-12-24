import { pino } from "pino";
import { describe, expect, it, vi } from "vitest";
import type { Queryable } from "../../db/pool.js";
import { RetryLaterError } from "../../jobs/errors.js";
import type { WebhookJobContext } from "../../jobs/registry.js";
import type { InboundInput, InboundResult, InboundService } from "../conversations/inbound.js";
import type { MediaIntake, MediaOutcome } from "../media/download.js";
import { PHONE_ID, SENDER, textMsg, waBody } from "./fixtures.js";
import { createWhatsAppHandler } from "./handler.js";

const SHOP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ACCOUNT = "a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1";
const imageMsg = (id: string, mediaId: string) => ({
  from: SENDER,
  id,
  timestamp: "1768472100",
  type: "image",
  image: { id: mediaId, mime_type: "image/jpeg" },
});

const audioMsg = (id: string, mediaId: string) => ({
  from: SENDER,
  id,
  timestamp: "1768472100",
  type: "audio",
  audio: { id: mediaId, mime_type: "audio/ogg; codecs=opus", voice: true },
});

function setup(
  outcome: MediaOutcome,
  opts: { attempts?: number; status?: "stored" | "duplicate" | "dropped" } = {},
) {
  const inbound: InboundService = {
    recordInbound: vi.fn((_s: string, i: InboundInput): Promise<InboundResult> => {
      if (opts.status === "dropped")
        return Promise.resolve({ status: "dropped", reason: "rate_limited" });
      return Promise.resolve({
        status: opts.status ?? "stored",
        customerId: "c",
        conversationId: "v",
        messageId: `msg-of-${i.externalMessageId}`,
        newCustomer: false,
        newConversation: false,
        throttled: false,
        aiAllowed: false,
      });
    }),
  };
  const fetchAndStore = vi.fn(() => Promise.resolve(outcome));
  const media: MediaIntake = { fetchAndStore };
  const statuses = { applyStatus: () => Promise.resolve(true) };
  const enqueued: { shopId: string; conversationId: string; messageId: string }[] = [];
  const voice = (shopId: string, conversationId: string, messageId: string) => ({
    shopId,
    eventType: "ai.transcribe",
    idempotencyKey: `ai.transcribe:${messageId}`,
    payload: { messageId, conversationId },
  });
  const image = (shopId: string, conversationId: string, messageId: string) => ({
    shopId,
    eventType: "ai.analyze_image",
    idempotencyKey: `ai.analyze_image:${messageId}`,
    payload: { messageId, conversationId },
  });
  const run = (payload: unknown, withMedia = true, withVoice = false, withImage = false) => {
    const ctx = {
      shopId: SHOP,
      inTx: (fn: (q: Queryable) => Promise<unknown>) =>
        fn({ query: () => Promise.resolve({ rows: [{ id: ACCOUNT }] }) } as unknown as Queryable),
      outbox: {
        enqueue: (
          _q: unknown,
          e: { shopId: string; payload: { conversationId: string; messageId: string } },
        ) => {
          enqueued.push({ shopId: e.shopId, ...e.payload });
          return Promise.resolve({ id: "e", inserted: true });
        },
      },
      signal: new AbortController().signal,
      logger: pino({ level: "silent" }),
      event: {
        id: "e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1",
        providerKey: "whatsapp",
        eventType: "messages",
        attempts: opts.attempts ?? 1,
      },
      payload,
    } as unknown as WebhookJobContext;
    return createWhatsAppHandler({
      inbound,
      statuses,
      ...(withMedia ? { media } : {}),
      ...(withVoice ? { voice } : {}),
      ...(withImage ? { image } : {}),
    })(ctx);
  };
  return { run, fetchAndStore, inbound, enqueued };
}

describe("whatsapp handler: customer files", () => {
  it("fetches the file of a stored message, with the message id from the inbound door", async () => {
    const t = setup({ status: "stored" });
    await t.run(waBody([imageMsg("wamid.1", "555"), textMsg("wamid.2", "hello")]));
    expect(t.fetchAndStore).toHaveBeenCalledTimes(1);
    expect(t.fetchAndStore).toHaveBeenCalledWith(SHOP, ACCOUNT, "msg-of-wamid.1", {
      kind: "image",
      mediaId: "555",
    });
  });

  it("also fetches for a duplicate (a repeated event finishes a file that failed before), but not for a dropped message", async () => {
    const dup = setup({ status: "stored" }, { status: "duplicate" });
    await dup.run(waBody([imageMsg("wamid.1", "555")]));
    expect(dup.fetchAndStore).toHaveBeenCalledTimes(1);
    const dropped = setup({ status: "stored" }, { status: "dropped" });
    await dropped.run(waBody([imageMsg("wamid.1", "555")]));
    expect(dropped.fetchAndStore).not.toHaveBeenCalled();
  });

  it("changes nothing when no media intake is given", async () => {
    const t = setup({ status: "stored" });
    await t.run(waBody([imageMsg("wamid.1", "555")]), false);
    expect(t.inbound.recordInbound).toHaveBeenCalledTimes(1);
    expect(t.fetchAndStore).not.toHaveBeenCalled();
  });

  it("does not hold back the message when the file is skipped", async () => {
    const t = setup({ status: "skipped", reason: "mime_not_allowed" });
    await expect(t.run(waBody([imageMsg("wamid.1", "555")]))).resolves.toBeUndefined();
  });

  it("repeats the event later when the file could not be fetched, but only a few times", async () => {
    await expect(
      setup({ status: "retry" }, { attempts: 1 }).run(waBody([imageMsg("wamid.1", "555")])),
    ).rejects.toBeInstanceOf(RetryLaterError);
    await expect(
      setup({ status: "retry" }, { attempts: 2 }).run(waBody([imageMsg("wamid.1", "555")])),
    ).rejects.toBeInstanceOf(RetryLaterError);
    await expect(
      setup({ status: "retry" }, { attempts: 3 }).run(waBody([imageMsg("wamid.1", "555")])),
    ).resolves.toBeUndefined();
  });

  it("still names exactly one phone number (nothing else changed)", async () => {
    const t = setup({ status: "stored" });
    await t.run(waBody([imageMsg("wamid.1", "555")], { phoneId: PHONE_ID }));
    expect(t.inbound.recordInbound).toHaveBeenCalledWith(
      SHOP,
      expect.objectContaining({ channelKey: "whatsapp", contentType: "image" }),
    );
  });
});

describe("whatsapp handler: voice notes (phase 31B)", () => {
  it("writes the transcription event of a stored voice note, with the ids from the inbound door", async () => {
    const t = setup({ status: "stored" });
    await t.run(waBody([audioMsg("wamid.1", "777"), textMsg("wamid.2", "hello")]), true, true);
    expect(t.enqueued).toEqual([
      { shopId: SHOP, conversationId: "v", messageId: "msg-of-wamid.1" },
    ]);
  });

  it("also writes it when the file was skipped (the job then answers with the fixed text)", async () => {
    const t = setup({ status: "skipped", reason: "mime_not_allowed" });
    await t.run(waBody([audioMsg("wamid.1", "777")]), true, true);
    expect(t.enqueued).toHaveLength(1);
  });

  it("also writes it for a repeated event (a duplicate message), and never for a dropped one", async () => {
    const dup = setup({ status: "stored" }, { status: "duplicate" });
    await dup.run(waBody([audioMsg("wamid.1", "777")]), true, true);
    expect(dup.enqueued).toHaveLength(1);
    const dropped = setup({ status: "stored" }, { status: "dropped" });
    await dropped.run(waBody([audioMsg("wamid.1", "777")]), true, true);
    expect(dropped.enqueued).toEqual([]);
  });

  it("waits while the download is still repeated, and writes it on the last try", async () => {
    const early = setup({ status: "retry" }, { attempts: 1 });
    await expect(
      early.run(waBody([audioMsg("wamid.1", "777")]), true, true),
    ).rejects.toBeInstanceOf(RetryLaterError);
    expect(early.enqueued).toEqual([]);
    const last = setup({ status: "retry" }, { attempts: 3 });
    await last.run(waBody([audioMsg("wamid.1", "777")]), true, true);
    expect(last.enqueued).toHaveLength(1);
  });

  it("writes it also when no file intake is configured (the job answers with the fixed text), but not for an image", async () => {
    const t = setup({ status: "stored" });
    await t.run(waBody([audioMsg("wamid.1", "777"), imageMsg("wamid.2", "555")]), false, true);
    expect(t.enqueued).toEqual([
      { shopId: SHOP, conversationId: "v", messageId: "msg-of-wamid.1" },
    ]);
  });

  it("changes nothing when no voice builder is given", async () => {
    const t = setup({ status: "stored" });
    await t.run(waBody([audioMsg("wamid.1", "777")]), true, false);
    expect(t.enqueued).toEqual([]);
  });
});

describe("whatsapp handler: pictures (phase 32B)", () => {
  it("writes the analysis event of a stored picture, and not for a text message", async () => {
    const t = setup({ status: "stored" });
    await t.run(
      waBody([imageMsg("wamid.1", "555"), textMsg("wamid.2", "hello")]),
      true,
      false,
      true,
    );
    expect(t.enqueued).toEqual([
      { shopId: SHOP, conversationId: "v", messageId: "msg-of-wamid.1" },
    ]);
  });

  it("keeps the voice event and the image event apart: a picture does not write the voice event", async () => {
    const t = setup({ status: "stored" });
    await t.run(waBody([imageMsg("wamid.1", "555")]), true, true, false);
    expect(t.enqueued).toEqual([]);
  });

  it("writes it when the file was skipped, waits while the download is repeated, writes it on the last try", async () => {
    const skipped = setup({ status: "skipped", reason: "mime_not_allowed" });
    await skipped.run(waBody([imageMsg("wamid.1", "555")]), true, false, true);
    expect(skipped.enqueued).toHaveLength(1);
    const early = setup({ status: "retry" }, { attempts: 1 });
    await expect(
      early.run(waBody([imageMsg("wamid.1", "555")]), true, false, true),
    ).rejects.toBeInstanceOf(RetryLaterError);
    expect(early.enqueued).toEqual([]);
    const last = setup({ status: "retry" }, { attempts: 3 });
    await last.run(waBody([imageMsg("wamid.1", "555")]), true, false, true);
    expect(last.enqueued).toHaveLength(1);
  });

  it("changes nothing when no image builder is given", async () => {
    const t = setup({ status: "stored" });
    await t.run(waBody([imageMsg("wamid.1", "555")]), true, false, false);
    expect(t.enqueued).toEqual([]);
  });
});
