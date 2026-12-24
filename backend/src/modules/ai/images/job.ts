import { PermanentJobError } from "../../../jobs/errors.js";
import type { OutboxEventInput } from "../../../jobs/outbox.js";
import type { OutboxHandler } from "../../../jobs/registry.js";
import type { ConversationsRepo } from "../../conversations/repo.js";
import { StorageError } from "../../media/index.js";
import type { MediaReader } from "../../media/index.js";
import type { AiGateway } from "../gateway/index.js";
import type { PromptsRepo } from "../prompts/repo.js";
import { analyzeImage, IMAGE_MAX_BYTES, toImageToSend } from "./analyze.js";
import type { ImageReads } from "./repo.js";
import type { SettledImage } from "./settle.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Same as the `retry.maxAttempts` of the registration in worker.ts: on the last try a failure becomes "a person looks" (the follow-up event with `unreadable`). */
export const IMAGE_MAX_ATTEMPTS = 3;
const SENDABLE_MIMES: readonly string[] = ["image/jpeg", "image/png", "image/webp"];

export interface AnalyzeDeps {
  reads: ImageReads;
  conversations: Pick<ConversationsRepo, "get">;
  agents: Pick<PromptsRepo, "agentOf">;
  gateway: Pick<AiGateway, "callPrompt">;
  /** Null when the bucket is not configured: every picture is then one that a person looks at. */
  storage: MediaReader | null;
  /** The follow-up event: the reply turn on the stored analysis. `unreadable` true asks for the fixed text and a hand-over instead. Built by the pipeline module (worker.ts passes it in). */
  turnEvent(
    shopId: string,
    conversationId: string,
    messageId: string,
    unreadable: boolean,
  ): OutboxEventInput;
  /** Phase 109: when the picture was read as a payment screenshot, this event hands it to the payment service (ids only). Without it nothing is handed over. */
  paymentProof?: (
    shopId: string,
    conversationId: string,
    messageId: string,
    mediaId: string,
  ) => OutboxEventInput;
}

type Plan =
  | { kind: "skip" }
  | { kind: "have" }
  | { kind: "unreadable" }
  | {
      kind: "analyze";
      agentId: string;
      mediaId: string;
      storagePath: string;
      mime: string;
      caption: string | null;
    };

/** The caption is what follows the marker "[image]" in the stored text (phase 22B). */
const captionOf = (text: string | null): string | null => {
  const c = (text ?? "").replace(/^\[image\]\s*/, "").trim();
  return c === "" ? null : c;
};

/**
 * The worker side of `ai.analyze_image` (phase 32B): turns ONE stored customer picture into a settled analysis and hands it to the reply
 * turn. Same shape and same rules as the transcription job of phase 31B:
 *  1. read (transaction): the message, its file row, the conversation. Nothing to do when the message is gone, is not an incoming customer
 *     image, was throttled, or the AI is no longer `on`. An analysis that already exists is not made again. A picture whose file is
 *     missing, deleted, of a type we do not send, too large, or without an agent is "unreadable" (a person looks, no model call);
 *  2. outside any transaction: read the file from the bucket, then the gateway (`callPrompt`, kind image: kill switch, budget, vision route,
 *     active prompt, one run row);
 *  3. write (transaction): the analysis (once, only while the file is stored) and the follow-up event, together.
 * A failure of the bucket or of the provider throws, so the row is tried again; on the LAST try, and for every final refusal of the
 * gateway, the follow-up carries `unreadable`. What the AI read from a picture is personal data: it goes to `message_media.analysis`
 * only, never to a log, a run row or an event.
 */
export function createAnalyzeHandler(deps: AnalyzeDeps): OutboxHandler {
  return async (ctx) => {
    const messageId = ctx.event.payload["messageId"];
    const conversationId = ctx.event.payload["conversationId"];
    if (
      typeof messageId !== "string" ||
      !UUID.test(messageId) ||
      typeof conversationId !== "string" ||
      !UUID.test(conversationId)
    ) {
      throw new PermanentJobError("ai.analyze_image event without valid ids");
    }
    const shopId = ctx.shopId;

    const plan = await ctx.inTx(async (q): Promise<Plan> => {
      const m = await deps.reads.readImage(q, shopId, messageId);
      if (
        !m ||
        m.direction !== "in" ||
        m.sender_type !== "customer" ||
        m.content_type !== "image" ||
        m.conversation_id !== conversationId ||
        m.throttled
      )
        return { kind: "skip" };
      const conv = await deps.conversations.get(q, shopId, conversationId);
      if (!conv || conv.ai_mode !== "on") return { kind: "skip" };
      if (m.analysis !== null && m.analysis !== undefined) return { kind: "have" };
      const mime = (m.mime ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
      const size = Number(m.size_bytes);
      if (
        !deps.storage ||
        m.media_id === null ||
        m.file_state !== "stored" ||
        m.storage_path === null ||
        !SENDABLE_MIMES.includes(mime) ||
        !(size > 0 && size <= IMAGE_MAX_BYTES)
      )
        return { kind: "unreadable" };
      const agentId = await deps.agents.agentOf(q, shopId, "customer_chat");
      if (agentId === null) return { kind: "unreadable" };
      return {
        kind: "analyze",
        agentId,
        mediaId: m.media_id,
        storagePath: m.storage_path,
        mime,
        caption: captionOf(m.text),
      };
    });
    if (plan.kind === "skip") return;

    let result: SettledImage | null = null;
    let unreadable = plan.kind === "unreadable";
    if (plan.kind === "analyze" && deps.storage) {
      const lastTry = ctx.event.attempts >= IMAGE_MAX_ATTEMPTS;
      let bytes: Uint8Array | null = null;
      try {
        bytes = await deps.storage.download(plan.storagePath, IMAGE_MAX_BYTES);
      } catch (err) {
        if (!(err instanceof StorageError)) throw err;
        if (err.kind === "unavailable" && !lastTry) throw err;
        unreadable = true;
      }
      if (bytes !== null) {
        const image = toImageToSend(plan.mime, bytes);
        if (image === null) {
          unreadable = true;
        } else {
          const out = await analyzeImage(deps.gateway, {
            ctx: {
              scope: "shop",
              agentKind: "customer_chat",
              agentId: plan.agentId,
              shopId,
              correlationId: `${ctx.event.eventType}:${messageId}`,
              conversationId,
            },
            image,
            caption: plan.caption,
          });
          if (out.ok) result = out.result;
          else if (
            (out.status === "provider_failed" ||
              out.status === "bad_output" ||
              out.status === "error") &&
            !lastTry
          )
            throw new Error(`image analysis failed: ${out.status}`);
          else unreadable = true;
        }
      }
    }

    await ctx.inTx(async (q) => {
      if (result !== null && plan.kind === "analyze")
        await deps.reads.saveAnalysis(q, shopId, plan.mediaId, result);
      // A payment screenshot also goes to the payment service, as a proof for a manual payment that waits for one. It never confirms; the reply turn below is unchanged.
      if (
        result !== null &&
        plan.kind === "analyze" &&
        result.kind === "payment_screenshot" &&
        deps.paymentProof
      )
        await ctx.outbox.enqueue(
          q,
          deps.paymentProof(shopId, conversationId, messageId, plan.mediaId),
        );
      await ctx.outbox.enqueue(q, deps.turnEvent(shopId, conversationId, messageId, unreadable));
    });
  };
}
