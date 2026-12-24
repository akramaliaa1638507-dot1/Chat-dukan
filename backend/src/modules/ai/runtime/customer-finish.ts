import type { Queryable } from "../../../db/pool.js";
import { DuplicateMessageError } from "../../conversations/repo.js";
import type { ConversationsRepo } from "../../conversations/repo.js";
import { writeHandoverNotification } from "../../notifications/handler.js";
import type { NotificationsRepo } from "../../notifications/repo.js";
import { TELEGRAM_SEND_EVENT } from "../../telegram/events.js";
import { WHATSAPP_SEND_EVENT } from "../../whatsapp/events.js";
import { replyClientKey } from "../pipeline/handler.js";
import type { TurnReads } from "../pipeline/handler.js";
import { fixedText } from "../reply/index.js";
import { conversationIdOf } from "./gateway-model.js";
import type { AgentRunDeps } from "./handler.js";

/**
 * Phase 33A-3c-1: `onFinished` of a customer chat run (docs/05 section 7.1e). Runs in the SAME transaction as the closing update of the run.
 * Same write stage as the reply pipeline (28B-2) and the same reply key per customer message, so one message never gets two replies, whichever
 * path answered:
 *   a succeeded run with a checked final text: that text is stored as an `ai` message (queued) and, on WhatsApp, the send event is written;
 *   any other end (a bound, a stop, a failure, an unsafe text): the SAFE FIXED text is stored, the conversation goes to a person (`ai_mode`
 *   `human`) and the `handover` notification is written.
 * Does nothing when the run is not a customer chat run of a message, when the conversation is gone or a person took over meanwhile, or when
 * the message already has a reply. It can only write a message, a notification and a send event: it has no way to start a run.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const URDU_SCRIPT = /[\u0600-\u06FF]/;

export function createCustomerFinisher(deps: {
  reads: TurnReads;
  conversations: Pick<
    ConversationsRepo,
    "get" | "lock" | "update" | "findMessageByClientKey" | "insertMessage"
  >;
  notifications: Pick<NotificationsRepo, "insert">;
}): NonNullable<AgentRunDeps["onFinished"]> {
  return async (q: Queryable, run, result, ctx) => {
    const conversationId = conversationIdOf(run.threadKey);
    const messageId = run.triggerRef;
    if (
      run.agentKind !== "customer_chat" ||
      run.triggerType !== "customer_message" ||
      conversationId === null ||
      messageId === null ||
      !UUID.test(messageId)
    )
      return;
    const shopId = run.shopId;
    if (!(await deps.conversations.lock(q, shopId, conversationId))) return;
    const conv = await deps.conversations.get(q, shopId, conversationId);
    if (!conv || conv.ai_mode !== "on") return;
    const key = replyClientKey(messageId);
    if (await deps.conversations.findMessageByClientKey(q, shopId, conversationId, key)) return;

    const ok = result.status === "succeeded" && result.final !== null && result.final.trim() !== "";
    let text: string;
    if (ok) text = (result.final as string).trim();
    else {
      const m = await deps.reads.readInbound(q, shopId, messageId);
      text = fixedText(URDU_SCRIPT.test(m?.text ?? "") ? "ur_script" : "en");
    }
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
        text,
        mediaId: null,
        languageCode: null,
        deliveryStatus: "queued",
        throttled: false,
      });
    } catch (err) {
      if (err instanceof DuplicateMessageError && err.which === "client") return;
      throw err;
    }
    if (!ok) {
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
  };
}
