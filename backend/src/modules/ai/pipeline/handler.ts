import { createHash } from "node:crypto";
import type { Queryable } from "../../../db/pool.js";
import { PermanentJobError } from "../../../jobs/errors.js";
import type { OutboxHandler } from "../../../jobs/registry.js";
import { DuplicateMessageError } from "../../conversations/repo.js";
import type { ConversationsRepo } from "../../conversations/repo.js";
import type { CustomersRepo } from "../../customers/repo.js";
import { writeHandoverNotification } from "../../notifications/handler.js";
import type { NotificationsRepo } from "../../notifications/repo.js";
import { TELEGRAM_SEND_EVENT } from "../../telegram/events.js";
import { WHATSAPP_SEND_EVENT } from "../../whatsapp/events.js";
import type { PromptsRepo } from "../prompts/repo.js";
import type { AddressDraft } from "../validation/index.js";
import { parseStoredImage } from "../images/settle.js";
import { fixedText } from "../reply/index.js";
import { runReplyTurn } from "./turn.js";
import type { TurnDeps, TurnResult } from "./turn.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The customer message the turn answers, as stored. */
export interface InboundRow {
  id: string;
  conversation_id: string;
  direction: "in" | "out";
  sender_type: string;
  content_type: string;
  text: string | null;
  /** Phase 31B: the transcript of a voice note (the text of an audio message is only the marker "[audio]"). Absent or null when there is none. */
  transcript?: string | null;
  /** Phase 32B: the stored analysis of a picture (`message_media.analysis`, the text of an image message is "[image]" or "[image] <caption>"). Absent or null when there is none. */
  analysis?: unknown;
}

/** Phase 31B: the longest transcript the AI answers. A longer voice note is a person's work: fixed text and hand-over (no model call). */
const VOICE_AI_MAX_CHARS = 1500;

export interface TurnReads {
  /** One message of the shop by id (row level security). Null when it does not exist. */
  readInbound(q: Queryable, shopId: string, messageId: string): Promise<InboundRow | null>;
}

export const pgTurnReads: TurnReads = {
  async readInbound(q, shopId, messageId) {
    const { rows } = await q.query<InboundRow>(
      `select m.id, m.conversation_id, m.direction, m.sender_type, m.content_type, m.text, md.transcript, md.analysis
         from public.messages m
         left join public.message_media md on md.shop_id = m.shop_id and md.id = m.media_id
        where m.shop_id = $1 and m.id = $2`,
      [shopId, messageId],
    );
    return rows[0] ?? null;
  },
};

/**
 * One key per answered message, so a retried job stores ONE reply. `messages.client_key` is a uuid with a unique index per conversation,
 * so the key is a uuid made from the message id (a hash, version 4 and variant bits set, deterministic).
 */
export function replyClientKey(messageId: string): string {
  const h = createHash("sha256").update(`ai.customer_turn.reply:${messageId}`).digest();
  h.writeUInt8((h.readUInt8(6) & 0x0f) | 0x40, 6);
  h.writeUInt8((h.readUInt8(8) & 0x3f) | 0x80, 8);
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

/** The saved address the pipeline starts from: the default one, else the first. Only the fields the check reads. */
export function pickAddress(
  rows: readonly {
    is_default: boolean;
    city: string;
    line1: string;
    line2: string | null;
    postal_code: string | null;
  }[],
): AddressDraft | undefined {
  const a = rows.find((r) => r.is_default) ?? rows[0];
  return a
    ? { city: a.city, line1: a.line1, line2: a.line2, postal_code: a.postal_code }
    : undefined;
}

export interface CustomerTurnDeps {
  turn: TurnDeps;
  reads: TurnReads;
  conversations: Pick<
    ConversationsRepo,
    "get" | "lock" | "update" | "findMessageByClientKey" | "insertMessage"
  >;
  customers: Pick<CustomersRepo, "addresses">;
  agents: Pick<PromptsRepo, "agentOf">;
  /** Phase 28B-3b: writes the `handover` notification (only `insert` is used). */
  notifications: Pick<NotificationsRepo, "insert">;
}

/**
 * The worker side of `ai.customer_turn` (phase 28B-2): answers ONE stored customer message. Order and why:
 *  1. read (transaction): the message, the conversation, whether this message already has a reply, the agent identity of the shop and the
 *     customer's saved address. Nothing to do when the message is gone, is not an inbound one, is not text, the AI is no longer `on`
 *     (a person took over) or a reply exists (a repeated job): the job ends without a call;
 *  2. the pipeline (NO transaction open: model calls and database reads of the pipeline have their own);
 *  3. write (transaction): the conversation is locked and read again. If a person took over meanwhile, the reply is dropped. Otherwise the
 *     reply is stored (sender `ai`, status `queued`, the key of step 1 makes a second run store nothing), the conversation is handed to a
 *     person (`ai_mode` `human`) when the reply is a fixed text, and on WhatsApp the send event is written in the same transaction.
 * A failed step 1 or 3 throws: the row is tried again and every effect is idempotent. Known gaps: a media message gets no reply from the
 * AI yet. Since 28B-3b a hand-over also writes a `handover` notification (and the event that sends it outside the app) in the SAME
 * transaction as the reply and the `human` mode; one key per customer message, so a retried job writes one notification.
 */
export function createCustomerTurnHandler(deps: CustomerTurnDeps): OutboxHandler {
  return async (ctx) => {
    const messageId = ctx.event.payload["messageId"];
    const conversationId = ctx.event.payload["conversationId"];
    if (
      typeof messageId !== "string" ||
      !UUID.test(messageId) ||
      typeof conversationId !== "string" ||
      !UUID.test(conversationId)
    ) {
      throw new PermanentJobError("ai.customer_turn event without valid ids");
    }
    const shopId = ctx.shopId;
    const key = replyClientKey(messageId);

    const snap = await ctx.inTx(async (q) => {
      const m = await deps.reads.readInbound(q, shopId, messageId);
      if (
        !m ||
        m.direction !== "in" ||
        m.sender_type !== "customer" ||
        m.conversation_id !== conversationId
      )
        return null;
      // A voice note is answered from its transcript (phase 31B); the marker text "[audio]" is never answered. `unreadable` comes from the
      // transcription job, which could not make a transcript: the fixed text and a hand-over follow. A PICTURE (phase 32B) is answered only
      // after its analysis is stored (or the job says `unreadable`): a payment screenshot, a document, an unreadable or doubtful picture
      // gets the fixed text and a hand-over (a person looks, the AI never judges a payment); a clear product photo is answered by the normal
      // turn with the caption and the one-line summary as the customer's text. `hold` is the reason of a fixed text with no model call.
      const unreadable = ctx.event.payload["unreadable"] === true;
      let text: string;
      let hold: string | null = null;
      if (m.content_type === "audio") {
        text = (m.transcript ?? "").trim();
        if (unreadable) hold = "voice_unreadable";
        else if (text === "") return null;
        else if (text.length > VOICE_AI_MAX_CHARS) hold = "voice_too_long";
      } else if (m.content_type === "image") {
        const caption = (m.text ?? "").replace(/^\[image\]\s*/, "").trim();
        const seen = parseStoredImage(m.analysis);
        if (unreadable) hold = "image_unreadable";
        else if (m.analysis === null || m.analysis === undefined) return null;
        else if (seen === null || seen.needs_merchant)
          hold = seen?.kind === "payment_screenshot" ? "image_payment" : "image_needs_shop";
        text = [caption, seen && seen.summary !== "" ? `[photo: ${seen.summary}]` : ""]
          .filter((t) => t !== "")
          .join("\n");
        if (hold === null && text === "") hold = "image_needs_shop";
      } else {
        text = (m.text ?? "").trim();
        if (text === "") return null;
      }
      const conv = await deps.conversations.get(q, shopId, conversationId);
      if (!conv || conv.ai_mode !== "on") return null;
      if (await deps.conversations.findMessageByClientKey(q, shopId, conversationId, key))
        return null;
      const agentId = await deps.agents.agentOf(q, shopId, "customer_chat");
      const address = pickAddress(await deps.customers.addresses(q, shopId, conv.customer_id));
      return { text, agentId, address, hold };
    });
    if (!snap) return;

    const result: TurnResult =
      snap.agentId === null
        ? {
            intent: "unclear",
            extractionStatus: "no_agent",
            mode: "fixed",
            reply: {
              text: fixedText("en"),
              source: "fixed",
              needsMerchant: true,
              reason: "no_agent",
            },
          }
        : snap.hold
          ? {
              intent: "unclear",
              extractionStatus: null,
              mode: "fixed",
              reply: {
                text: fixedText("en"),
                source: "fixed",
                needsMerchant: true,
                reason: snap.hold,
              },
            }
          : await runReplyTurn(deps.turn, {
              ctx: {
                scope: "shop",
                agentKind: "customer_chat",
                agentId: snap.agentId,
                shopId,
                correlationId: `${ctx.event.eventType}:${messageId}`,
                conversationId,
              },
              text: snap.text,
              ...(snap.address ? { address: snap.address } : {}),
            });

    await ctx.inTx(async (q) => {
      if (!(await deps.conversations.lock(q, shopId, conversationId))) return;
      const conv = await deps.conversations.get(q, shopId, conversationId);
      if (!conv || conv.ai_mode !== "on") return;
      if (await deps.conversations.findMessageByClientKey(q, shopId, conversationId, key)) return;
      let stored;
      try {
        stored = await deps.conversations.insertMessage(q, shopId, {
          conversationId,
          direction: "out",
          senderType: "ai",
          senderMembershipId: null,
          externalMessageId: null,
          clientKey: key,
          contentType: "text",
          text: result.reply.text,
          mediaId: null,
          languageCode: null,
          deliveryStatus: "queued",
          throttled: false,
        });
      } catch (err) {
        if (err instanceof DuplicateMessageError && err.which === "client") return;
        throw err;
      }
      if (result.reply.needsMerchant) {
        await deps.conversations.update(q, shopId, conversationId, { aiMode: "human" });
        await writeHandoverNotification(
          q,
          { repo: deps.notifications, outbox: ctx.outbox },
          { shopId, conversationId, messageId },
        );
      }
      if (conv.channel_key === "whatsapp") {
        await ctx.outbox.enqueue(q, {
          shopId,
          eventType: WHATSAPP_SEND_EVENT,
          idempotencyKey: `whatsapp.send:${stored.id}`,
          aggregateType: "message",
          aggregateId: stored.id,
          threadKey: `conv:${conversationId}`,
          payload: { messageId: stored.id },
        });
      }
      // Phase 168: an AI reply on a Telegram conversation.
      if (conv.channel_key === "telegram") {
        await ctx.outbox.enqueue(q, {
          shopId,
          eventType: TELEGRAM_SEND_EVENT,
          idempotencyKey: `telegram.send:${stored.id}`,
          aggregateType: "message",
          aggregateId: stored.id,
          threadKey: `conv:${conversationId}`,
          payload: { messageId: stored.id },
        });
      }
    });
  };
}
