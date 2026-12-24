import { describe, expect, it } from "vitest";
import { createAnalyzeHandler, IMAGE_MAX_ATTEMPTS } from "./job.js";
import type { AnalyzeDeps } from "./job.js";
import type { ImageRow } from "./repo.js";
import { imageAnalyzeEvent } from "./events.js";
import { IMAGE_MAX_BYTES } from "./analyze.js";
import { NO_PAYMENT, UNREADABLE_IMAGE } from "./settle.js";
import type { SettledImage } from "./settle.js";
import { StorageError } from "../../media/index.js";
import { PermanentJobError } from "../../../jobs/errors.js";
import type { OutboxJobContext } from "../../../jobs/registry.js";
import type { OutboxEventInput } from "../../../jobs/outbox.js";
import type { ImageOutcome, ImageInput } from "./analyze.js";

const SHOP = "22222222-2222-4222-8222-222222222222";
const CONV = "33333333-3333-4333-8333-333333333333";
const MSG = "44444444-4444-4444-8444-444444444444";
const MEDIA = "55555555-5555-4555-8555-555555555555";
const AGENT = "11111111-1111-4111-8111-111111111111";

const row = (o: Partial<ImageRow> = {}): ImageRow => ({
  id: MSG,
  conversation_id: CONV,
  direction: "in",
  sender_type: "customer",
  content_type: "image",
  throttled: false,
  text: "[image] ye shirt kitne ki hai",
  media_id: MEDIA,
  mime: "image/jpeg",
  size_bytes: 50000,
  file_state: "stored",
  storage_path: `${SHOP}/${MSG}`,
  analysis: null,
  ...o,
});
const seen = (o: Partial<SettledImage> = {}): SettledImage => ({
  kind: "product_photo",
  confidence_milli: 900,
  legible: true,
  summary: "A red shirt",
  payment: NO_PAYMENT,
  amount_minor: null,
  needs_merchant: false,
  ...o,
});

interface Opts {
  row?: ImageRow | null;
  aiMode?: string;
  agent?: string | null;
  storage?: "ok" | "gone" | "down" | "none";
  out?: ImageOutcome;
  attempts?: number;
}

function setup(o: Opts = {}) {
  const enqueued: OutboxEventInput[] = [];
  const saved: { mediaId: string; analysis: SettledImage }[] = [];
  const calls: ImageInput[] = [];
  const downloads: { path: string; max: number }[] = [];
  const storageMode = o.storage ?? "ok";
  const deps: AnalyzeDeps = {
    reads: {
      readImage: async () => (o.row === undefined ? row() : o.row),
      saveAnalysis: async (_q, _s, mediaId, analysis) => {
        saved.push({ mediaId, analysis });
        return true;
      },
    },
    conversations: { get: async () => ({ id: CONV, ai_mode: o.aiMode ?? "on" }) as never },
    agents: { agentOf: async () => (o.agent === undefined ? AGENT : o.agent) },
    gateway: {
      callPrompt: (async (input: {
        ctx: ImageInput["ctx"];
        image?: ImageInput["image"];
        user: string;
      }) => {
        calls.push({
          ctx: input.ctx,
          image: input.image as ImageInput["image"],
          caption: input.user,
        });
        const r = o.out ?? { ok: true, result: seen() };
        return r.ok
          ? {
              ok: true,
              data: {
                kind: r.result.kind,
                confidence_milli: r.result.confidence_milli,
                legible: r.result.legible,
                summary: r.result.summary,
                payment: r.result.payment,
              },
              usage: { input_tokens: 1, output_tokens: 1 },
              costMicro: 1,
              provider: "openai",
              model: "m",
              routeUsed: "primary",
            }
          : { ok: false, status: r.status, reason: "r" };
      }) as never,
    },
    storage:
      storageMode === "none"
        ? null
        : {
            download: async (path, max) => {
              downloads.push({ path, max });
              if (storageMode === "gone") throw new StorageError("rejected", 404);
              if (storageMode === "down") throw new StorageError("unavailable", 503);
              return new Uint8Array([1, 2, 3]);
            },
          },
    turnEvent: (shopId, conversationId, messageId, unreadable) => ({
      shopId,
      eventType: "ai.customer_turn",
      idempotencyKey: `k:${messageId}`,
      payload: { messageId, conversationId, unreadable },
    }),
  };
  const ctx = (
    payload: Record<string, unknown> = { messageId: MSG, conversationId: CONV },
  ): OutboxJobContext =>
    ({
      shopId: SHOP,
      inTx: async (fn: (q: never) => Promise<unknown>) => fn({} as never),
      outbox: {
        enqueue: async (_q: unknown, e: OutboxEventInput) => {
          enqueued.push(e);
          return { id: "e", inserted: true };
        },
      },
      signal: new AbortController().signal,
      logger: {} as never,
      event: {
        id: "e1",
        eventType: "ai.analyze_image",
        aggregateType: "message",
        aggregateId: MSG,
        threadKey: `conv:${CONV}`,
        payload,
        attempts: o.attempts ?? 1,
      },
    }) as unknown as OutboxJobContext;
  return { handler: createAnalyzeHandler(deps), ctx, enqueued, saved, calls, downloads };
}

const followUp = (unreadable: boolean) => ({
  shopId: SHOP,
  eventType: "ai.customer_turn",
  idempotencyKey: `k:${MSG}`,
  payload: { messageId: MSG, conversationId: CONV, unreadable },
});

describe("imageAnalyzeEvent", () => {
  it("carries ids only, one key per message, and the thread of the conversation", () => {
    expect(imageAnalyzeEvent(SHOP, CONV, MSG)).toEqual({
      shopId: SHOP,
      eventType: "ai.analyze_image",
      idempotencyKey: `ai.analyze_image:${MSG}`,
      aggregateType: "message",
      aggregateId: MSG,
      threadKey: `conv:${CONV}`,
      payload: { messageId: MSG, conversationId: CONV },
    });
  });
});

describe("createAnalyzeHandler: a picture becomes an analysis", () => {
  it("reads the file, calls the gateway as the customer chat agent with the picture and the caption, stores the settled result and writes the follow-up", async () => {
    const t = setup();
    await t.handler(t.ctx());
    expect(t.downloads).toEqual([{ path: `${SHOP}/${MSG}`, max: IMAGE_MAX_BYTES }]);
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]?.ctx).toEqual({
      scope: "shop",
      agentKind: "customer_chat",
      agentId: AGENT,
      shopId: SHOP,
      correlationId: `ai.analyze_image:${MSG}`,
      conversationId: CONV,
    });
    expect(t.calls[0]?.image).toEqual({ mime: "image/jpeg", base64: "AQID" });
    expect(t.calls[0]?.caption).toContain(
      "<customer_caption>\nye shirt kitne ki hai\n</customer_caption>",
    );
    expect(t.saved).toHaveLength(1);
    expect(t.saved[0]?.mediaId).toBe(MEDIA);
    expect(t.saved[0]?.analysis.kind).toBe("product_photo");
    expect(t.enqueued).toEqual([followUp(false)]);
  });

  it("a picture without a caption sends an empty caption block", async () => {
    const t = setup({ row: row({ text: "[image]" }) });
    await t.handler(t.ctx());
    expect(t.calls[0]?.caption).toContain("<customer_caption>\n\n</customer_caption>");
  });

  it("does nothing for a message that is gone, not incoming, not an image (a sticker too), from another conversation, or throttled", async () => {
    for (const r of [
      null,
      row({ direction: "out" }),
      row({ sender_type: "ai" }),
      row({ content_type: "text" }),
      row({ content_type: "sticker" }),
      row({ conversation_id: MSG }),
      row({ throttled: true }),
    ]) {
      const t = setup({ row: r });
      await t.handler(t.ctx());
      expect(t.calls).toHaveLength(0);
      expect(t.enqueued).toEqual([]);
    }
  });

  it("does nothing when a person has taken over (AI mode is not on)", async () => {
    const t = setup({ aiMode: "human" });
    await t.handler(t.ctx());
    expect(t.calls).toHaveLength(0);
    expect(t.downloads).toEqual([]);
    expect(t.enqueued).toEqual([]);
  });

  it("does not analyze twice: an existing analysis only writes the follow-up again (a repeated job)", async () => {
    const t = setup({ row: row({ analysis: seen() }) });
    await t.handler(t.ctx());
    expect(t.calls).toHaveLength(0);
    expect(t.downloads).toEqual([]);
    expect(t.saved).toEqual([]);
    expect(t.enqueued).toEqual([followUp(false)]);
  });

  it("rejects an event without valid ids as final", async () => {
    const t = setup();
    await expect(t.handler(t.ctx({ messageId: "x", conversationId: CONV }))).rejects.toBeInstanceOf(
      PermanentJobError,
    );
  });
});

describe("createAnalyzeHandler: a picture that cannot be read", () => {
  it("asks for the fixed text and a hand-over, without a call, when there is no file row, the file is deleted, or no bucket is configured", async () => {
    for (const o of [
      { row: row({ media_id: null, mime: null, storage_path: null, file_state: null }) },
      { row: row({ file_state: "pending_delete" }) },
      { storage: "none" as const },
    ]) {
      const t = setup(o);
      await t.handler(t.ctx());
      expect(t.calls).toHaveLength(0);
      expect(t.saved).toEqual([]);
      expect(t.enqueued).toEqual([followUp(true)]);
    }
  });

  it("never sends a type that is not on the list, or a file over the limit, or an empty one", async () => {
    for (const r of [
      row({ mime: "image/gif" }),
      row({ mime: "image/heic" }),
      row({ mime: "application/pdf" }),
      row({ size_bytes: IMAGE_MAX_BYTES + 1 }),
      row({ size_bytes: 0 }),
    ]) {
      const t = setup({ row: r });
      await t.handler(t.ctx());
      expect(t.calls).toHaveLength(0);
      expect(t.downloads).toEqual([]);
      expect(t.enqueued).toEqual([followUp(true)]);
    }
    const edge = setup({
      row: row({ size_bytes: String(IMAGE_MAX_BYTES), mime: "image/png; x=1" }),
    });
    await edge.handler(edge.ctx());
    expect(edge.calls).toHaveLength(1);
  });

  it("is unreadable when the shop has no customer chat agent, or the file is gone from the bucket", async () => {
    const noAgent = setup({ agent: null });
    await noAgent.handler(noAgent.ctx());
    expect(noAgent.calls).toHaveLength(0);
    expect(noAgent.enqueued).toEqual([followUp(true)]);
    const gone = setup({ storage: "gone" });
    await gone.handler(gone.ctx());
    expect(gone.calls).toHaveLength(0);
    expect(gone.enqueued).toEqual([followUp(true)]);
  });

  it("every final refusal of the gateway becomes the fixed text and a hand-over, and nothing is stored", async () => {
    for (const status of ["blocked", "over_budget", "scope_denied", "no_route", "no_prompt"]) {
      const t = setup({ out: { ok: false, status, result: UNREADABLE_IMAGE } });
      await t.handler(t.ctx());
      expect(t.saved).toEqual([]);
      expect(t.enqueued, status).toEqual([followUp(true)]);
    }
  });
});

describe("createAnalyzeHandler: temporary failures are tried again, then give up", () => {
  it("throws when the bucket or the provider fails, while tries are left", async () => {
    const down = setup({ storage: "down", attempts: 1 });
    await expect(down.handler(down.ctx())).rejects.toBeInstanceOf(StorageError);
    expect(down.enqueued).toEqual([]);
    for (const status of ["provider_failed", "bad_output", "error"]) {
      const t = setup({
        out: { ok: false, status, result: UNREADABLE_IMAGE },
        attempts: IMAGE_MAX_ATTEMPTS - 1,
      });
      await expect(t.handler(t.ctx())).rejects.toThrow(`image analysis failed: ${status}`);
      expect(t.enqueued).toEqual([]);
    }
  });

  it("on the last try the same failures become the fixed text and a hand-over", async () => {
    const down = setup({ storage: "down", attempts: IMAGE_MAX_ATTEMPTS });
    await down.handler(down.ctx());
    expect(down.enqueued).toEqual([followUp(true)]);
    const prov = setup({
      out: { ok: false, status: "provider_failed", result: UNREADABLE_IMAGE },
      attempts: IMAGE_MAX_ATTEMPTS,
    });
    await prov.handler(prov.ctx());
    expect(prov.enqueued).toEqual([followUp(true)]);
  });
});
