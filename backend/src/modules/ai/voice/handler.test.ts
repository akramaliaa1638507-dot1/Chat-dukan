import { describe, expect, it } from "vitest";
import { createTranscribeHandler, VOICE_MAX_ATTEMPTS } from "./handler.js";
import type { TranscribeDeps } from "./handler.js";
import type { VoiceRow } from "./repo.js";
import { voiceTranscribeEvent } from "./events.js";
import { StorageError } from "../../media/index.js";
import { PermanentJobError } from "../../../jobs/errors.js";
import type { OutboxJobContext } from "../../../jobs/registry.js";
import type { OutboxEventInput } from "../../../jobs/outbox.js";
import type { TranscribeCallInput, TranscribeOutcome } from "../gateway/index.js";

const SHOP = "22222222-2222-4222-8222-222222222222";
const CONV = "33333333-3333-4333-8333-333333333333";
const MSG = "44444444-4444-4444-8444-444444444444";
const MEDIA = "55555555-5555-4555-8555-555555555555";
const AGENT = "11111111-1111-4111-8111-111111111111";

const row = (o: Partial<VoiceRow> = {}): VoiceRow => ({
  id: MSG,
  conversation_id: CONV,
  direction: "in",
  sender_type: "customer",
  content_type: "audio",
  throttled: false,
  media_id: MEDIA,
  mime: "audio/ogg",
  size_bytes: 20000,
  file_state: "stored",
  storage_path: `${SHOP}/${MSG}`,
  transcript: null,
  ...o,
});
const okOut = (text: string): TranscribeOutcome => ({
  ok: true,
  text,
  costMicro: 5,
  audioSeconds: 14,
  provider: "openai",
  model: "m",
  routeUsed: "primary",
});

interface Opts {
  row?: VoiceRow | null;
  aiMode?: string;
  agent?: string | null;
  storage?: "ok" | "gone" | "down" | "none";
  out?: TranscribeOutcome | (() => TranscribeOutcome);
  attempts?: number;
}

function setup(o: Opts = {}) {
  const enqueued: OutboxEventInput[] = [];
  const saved: { mediaId: string; text: string }[] = [];
  const calls: TranscribeCallInput[] = [];
  const downloads: string[] = [];
  const storageMode = o.storage ?? "ok";
  const deps: TranscribeDeps = {
    reads: {
      readVoice: async () => (o.row === undefined ? row() : o.row),
      saveTranscript: async (_q, _s, mediaId, text) => {
        saved.push({ mediaId, text });
        return true;
      },
    },
    conversations: { get: async () => ({ id: CONV, ai_mode: o.aiMode ?? "on" }) as never },
    agents: { agentOf: async () => (o.agent === undefined ? AGENT : o.agent) },
    gateway: {
      transcribe: async (input) => {
        calls.push(input);
        const r = o.out ?? okOut("2 kilo cheeni chahiye");
        return typeof r === "function" ? r() : r;
      },
    },
    storage:
      storageMode === "none"
        ? null
        : {
            download: async (path) => {
              downloads.push(path);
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
        eventType: "ai.transcribe",
        aggregateType: "message",
        aggregateId: MSG,
        threadKey: `conv:${CONV}`,
        payload,
        attempts: o.attempts ?? 1,
      },
    }) as unknown as OutboxJobContext;
  return { handler: createTranscribeHandler(deps), ctx, enqueued, saved, calls, downloads };
}

const followUp = (unreadable: boolean) => ({
  shopId: SHOP,
  eventType: "ai.customer_turn",
  idempotencyKey: `k:${MSG}`,
  payload: { messageId: MSG, conversationId: CONV, unreadable },
});

describe("voiceTranscribeEvent", () => {
  it("carries ids only, one key per message, and the thread of the conversation", () => {
    expect(voiceTranscribeEvent(SHOP, CONV, MSG)).toEqual({
      shopId: SHOP,
      eventType: "ai.transcribe",
      idempotencyKey: `ai.transcribe:${MSG}`,
      aggregateType: "message",
      aggregateId: MSG,
      threadKey: `conv:${CONV}`,
      payload: { messageId: MSG, conversationId: CONV },
    });
  });
});

describe("createTranscribeHandler: a voice note becomes text", () => {
  it("reads the file, calls the gateway on the audio route as the customer chat agent, stores the transcript and writes the follow-up", async () => {
    const t = setup();
    await t.handler(t.ctx());
    expect(t.downloads).toEqual([`${SHOP}/${MSG}`]);
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]?.route).toBe("voice_transcribe");
    expect(t.calls[0]?.ctx).toEqual({
      scope: "shop",
      agentKind: "customer_chat",
      agentId: AGENT,
      shopId: SHOP,
      correlationId: `ai.transcribe:${MSG}`,
      conversationId: CONV,
    });
    expect(t.calls[0]?.audio.filename).toBe("voice.ogg");
    expect(t.calls[0]?.audio.mime).toBe("audio/ogg");
    expect(t.saved).toEqual([{ mediaId: MEDIA, text: "2 kilo cheeni chahiye" }]);
    expect(t.enqueued).toEqual([followUp(false)]);
  });

  it("trims the text and keeps at most 8000 characters", async () => {
    const t = setup({ out: okOut(`  ${"a".repeat(9000)}  `) });
    await t.handler(t.ctx());
    expect(t.saved[0]?.text).toHaveLength(8000);
  });

  it("does nothing for a message that is gone, not incoming, not audio, from another conversation, or throttled", async () => {
    for (const r of [
      null,
      row({ direction: "out" }),
      row({ sender_type: "ai" }),
      row({ content_type: "text" }),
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

  it("does not transcribe twice: an existing transcript only writes the follow-up again (a repeated job)", async () => {
    const t = setup({ row: row({ transcript: "already there" }) });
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

describe("createTranscribeHandler: a note that cannot be read", () => {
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

  it("never sends a type that is not on the list (no cost, no failing call)", async () => {
    for (const mime of ["audio/amr", "audio/aac", "video/mp4"]) {
      const t = setup({ row: row({ mime }) });
      await t.handler(t.ctx());
      expect(t.calls).toHaveLength(0);
      expect(t.enqueued).toEqual([followUp(true)]);
    }
  });

  it("never sends a note over one mebibyte (the cost would only be known after the call), but sends one right at the limit", async () => {
    const big = setup({ row: row({ size_bytes: 1024 * 1024 + 1 }) });
    await big.handler(big.ctx());
    expect(big.calls).toHaveLength(0);
    expect(big.downloads).toEqual([]);
    expect(big.enqueued).toEqual([followUp(true)]);
    const edge = setup({ row: row({ size_bytes: String(1024 * 1024) }) });
    await edge.handler(edge.ctx());
    expect(edge.calls).toHaveLength(1);
  });

  it("is unreadable when the shop has no customer chat agent", async () => {
    const t = setup({ agent: null });
    await t.handler(t.ctx());
    expect(t.calls).toHaveLength(0);
    expect(t.enqueued).toEqual([followUp(true)]);
  });

  it("is unreadable when the file is gone from the bucket (a final no), and for an empty transcript (silence)", async () => {
    const gone = setup({ storage: "gone" });
    await gone.handler(gone.ctx());
    expect(gone.calls).toHaveLength(0);
    expect(gone.enqueued).toEqual([followUp(true)]);
    const silent = setup({ out: okOut("   ") });
    await silent.handler(silent.ctx());
    expect(silent.saved).toEqual([]);
    expect(silent.enqueued).toEqual([followUp(true)]);
  });

  it("every final refusal of the gateway becomes the fixed text and a hand-over", async () => {
    for (const status of [
      "blocked",
      "over_budget",
      "scope_denied",
      "no_route",
      "no_prompt",
    ] as const) {
      const t = setup({ out: { ok: false, status, reason: "r" } });
      await t.handler(t.ctx());
      expect(t.saved).toEqual([]);
      expect(t.enqueued, status).toEqual([followUp(true)]);
    }
  });
});

describe("createTranscribeHandler: temporary failures are tried again, then give up", () => {
  it("throws when the bucket or the provider fails, while tries are left", async () => {
    const down = setup({ storage: "down", attempts: 1 });
    await expect(down.handler(down.ctx())).rejects.toBeInstanceOf(StorageError);
    expect(down.enqueued).toEqual([]);
    for (const status of ["provider_failed", "bad_output"] as const) {
      const t = setup({
        out: { ok: false, status, reason: "timeout" },
        attempts: VOICE_MAX_ATTEMPTS - 1,
      });
      await expect(t.handler(t.ctx())).rejects.toThrow("transcription failed: timeout");
      expect(t.enqueued).toEqual([]);
    }
  });

  it("on the last try the same failures become the fixed text and a hand-over", async () => {
    const down = setup({ storage: "down", attempts: VOICE_MAX_ATTEMPTS });
    await down.handler(down.ctx());
    expect(down.enqueued).toEqual([followUp(true)]);
    const prov = setup({
      out: { ok: false, status: "provider_failed", reason: "timeout" },
      attempts: VOICE_MAX_ATTEMPTS,
    });
    await prov.handler(prov.ctx());
    expect(prov.enqueued).toEqual([followUp(true)]);
  });
});
