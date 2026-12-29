import type { UsageGate } from "../../billing/usage.js";
import { PermanentJobError } from "../../../jobs/errors.js";
import type { OutboxEventInput } from "../../../jobs/outbox.js";
import type { OutboxHandler } from "../../../jobs/registry.js";
import type { ConversationsRepo } from "../../conversations/repo.js";
import { estimateAudioSeconds } from "../gateway/cost.js";
import { StorageError } from "../../media/index.js";
import type { MediaReader } from "../../media/index.js";
import type { AiGateway } from "../gateway/index.js";
import type { PromptsRepo } from "../prompts/repo.js";
import type { VoiceReads } from "./repo.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The audio route of the gateway (a row in `ai_routes`, added by the owner: brief item 325). */
const VOICE_ROUTE = "voice_transcribe";
/** The most the database keeps of one transcript (`message_media.transcript`). */
const TRANSCRIPT_MAX_CHARS = 8000;
/** Same as the `retry.maxAttempts` of the registration in worker.ts: on the last try a failure becomes the fixed text for a note that cannot be read. */
export const VOICE_MAX_ATTEMPTS = 3;
/**
 * The largest note that is sent to the provider. Above it the note is "unreadable" BEFORE any call (fixed text and a hand-over, no cost): a
 * long note is a person's work anyway (the AI answers at most 1500 characters of transcript), and without this cap the cost of a note is only
 * known after the call. One mebibyte is a few minutes of a WhatsApp voice note; the number is a guess for the owner to confirm (brief item 329).
 */
const SEND_MAX_BYTES = 1024 * 1024;
/** The largest file read from the bucket. The WhatsApp download stops at 16 MB for audio (media/rules.ts); this is the same number. */
const READ_MAX_BYTES = 16 * 1024 * 1024;

/**
 * Types sent to the provider, with the file name it needs. Anything else is NOT sent (no cost, no failing call) and counts as a note that
 * cannot be read. WhatsApp voice notes are `audio/ogg`. The list of types the provider accepts is from memory and NOT yet checked
 * against its documentation (brief item 329).
 */
const SENDABLE: Readonly<Record<string, string>> = { "audio/ogg": "voice.ogg", "audio/mpeg": "voice.mp3", "audio/mp4": "voice.m4a" };

export interface TranscribeDeps {
  reads: VoiceReads;
  conversations: Pick<ConversationsRepo, "get">;
  agents: Pick<PromptsRepo, "agentOf">;
  gateway: Pick<AiGateway, "transcribe">;
  /** Null when the bucket is not configured: every voice note is then a note that cannot be read. */
  storage: MediaReader | null;
  /** The follow-up event: the AI reply on the transcript. `unreadable` true asks for the fixed text and a hand-over instead. Built by the pipeline module (worker.ts passes it in). */
  turnEvent(shopId: string, conversationId: string, messageId: string, unreadable: boolean): OutboxEventInput;
  /** Phase 229: the plan limit. Absent: nothing is limited. */
  usage?: UsageGate;
}

type Plan =
  | { kind: "skip" }
  | { kind: "have" }
  | { kind: "unreadable" }
  | { kind: "transcribe"; agentId: string; mediaId: string; storagePath: string; mime: string };

/**
 * The worker side of `ai.transcribe` (phase 31B): turns ONE stored voice note into text and hands it to the reply turn. Order and why:
 *  1. read (transaction): the message, its file row, the conversation. Nothing to do when the message is gone, is not an incoming customer
 *     voice note, was throttled (a flooding sender costs nothing), or the AI is no longer `on`. A transcript that already exists is not
 *     made again (a repeated job). A note whose file is missing, deleted, of a type we do not send, or without an agent is "unreadable";
 *  2. outside any transaction: read the file from the bucket, then the gateway (`transcribe`: kill switch, budget, route, price, one run row);
 *  3. write (transaction): the transcript (once) and the follow-up event of the reply turn, together.
 * A failure of the bucket or of the provider throws, so the row is tried again; on the LAST try, and for every final refusal of the gateway
 * (no budget, no route, no price, blocked), the customer gets the fixed text and a person is told (the follow-up event with `unreadable`).
 * The text of the customer's voice is personal data: it is written to `message_media.transcript` only, never to a log, a run row or an event.
 */
export function createTranscribeHandler(deps: TranscribeDeps): OutboxHandler {
  return async (ctx) => {
    const messageId = ctx.event.payload["messageId"];
    const conversationId = ctx.event.payload["conversationId"];
    if (typeof messageId !== "string" || !UUID.test(messageId) || typeof conversationId !== "string" || !UUID.test(conversationId)) {
      throw new PermanentJobError("ai.transcribe event without valid ids");
    }
    const shopId = ctx.shopId;

    const plan = await ctx.inTx(async (q): Promise<Plan> => {
      const m = await deps.reads.readVoice(q, shopId, messageId);
      if (!m || m.direction !== "in" || m.sender_type !== "customer" || m.content_type !== "audio" || m.conversation_id !== conversationId || m.throttled) return { kind: "skip" };
      const conv = await deps.conversations.get(q, shopId, conversationId);
      if (!conv || conv.ai_mode !== "on") return { kind: "skip" };
      if (m.transcript !== null) return { kind: "have" };
      const mime = (m.mime ?? "").toLowerCase();
      if (!deps.storage || m.media_id === null || m.file_state !== "stored" || m.storage_path === null || SENDABLE[mime] === undefined || Number(m.size_bytes) > SEND_MAX_BYTES) return { kind: "unreadable" };
      const agentId = await deps.agents.agentOf(q, shopId, "customer_chat", true);
      if (agentId === null) return { kind: "unreadable" };
      return { kind: "transcribe", agentId, mediaId: m.media_id, storagePath: m.storage_path, mime };
    });
    if (plan.kind === "skip") return;

    let transcript: string | null = null;
    let unreadable = plan.kind === "unreadable";
    if (plan.kind === "transcribe" && deps.storage) {
      const lastTry = ctx.event.attempts >= VOICE_MAX_ATTEMPTS;
      let bytes: Uint8Array | null = null;
      try {
        bytes = await deps.storage.download(plan.storagePath, READ_MAX_BYTES);
      } catch (err) {
        if (!(err instanceof StorageError)) throw err;
        if (err.kind === "unavailable" && !lastTry) throw err;
        unreadable = true;
      }
      // Over the plan's limit: no call; a person listens (same path as an unreadable note).
      if (bytes !== null && deps.usage && !(await deps.usage(ctx.inTx, { shopId, meter: "voice_minute", quantity: estimateAudioSeconds(bytes.byteLength) || 1, key: `voice:${messageId}` }))) {
        unreadable = true;
        bytes = null;
      }
      if (bytes !== null) {
        const out = await deps.gateway.transcribe({
          ctx: { scope: "shop", agentKind: "customer_chat", agentId: plan.agentId, shopId, correlationId: `${ctx.event.eventType}:${messageId}`, conversationId },
          route: VOICE_ROUTE,
          audio: { mime: plan.mime, filename: SENDABLE[plan.mime] ?? "voice.ogg", bytes },
        });
        if (out.ok) {
          const text = out.text.trim().slice(0, TRANSCRIPT_MAX_CHARS);
          if (text === "") unreadable = true;
          else transcript = text;
        } else if ((out.status === "provider_failed" || out.status === "bad_output") && !lastTry) {
          throw new Error(`transcription failed: ${out.reason}`);
        } else {
          unreadable = true;
        }
      }
    }

    await ctx.inTx(async (q) => {
      if (transcript !== null && plan.kind === "transcribe") await deps.reads.saveTranscript(q, shopId, plan.mediaId, transcript);
      await ctx.outbox.enqueue(q, deps.turnEvent(shopId, conversationId, messageId, unreadable));
    });
  };
}
