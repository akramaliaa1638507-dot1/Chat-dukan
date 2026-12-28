import type {
  ConversationPage,
  ConversationSummary,
  ListConversationsQuery,
  ListMessagesQuery,
  MessagePage,
  SendMessageRequest,
  SendMessageResult,
  SendWhatsAppTemplateRequest,
  UpdateConversationRequest,
} from "@chatdukan/shared";
import { renderTemplate, templateVariableCount } from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../db/pool.js";
import type { Outbox } from "../../jobs/outbox.js";
import { consumeUsage, UsageRefused } from "../billing/usage.js";
import { HttpError } from "../../problem.js";
import { TELEGRAM_SEND_EVENT } from "../telegram/events.js";
import { META_SEND_EVENT } from "../meta-chat/events.js";
import { EMAIL_SEND_EVENT } from "../email/events.js";
import { WHATSAPP_SEND_EVENT } from "../whatsapp/events.js";
import type { TemplatesRepo } from "../whatsapp-templates/repo.js";
import { DuplicateMessageError } from "./repo.js";
import type { ConversationPatch, ConversationRow, ConversationsRepo, MessageRow } from "./repo.js";

/** Facts about the shop and the caller, from the verified membership (never from the client). */
export interface ConversationsShop {
  id: string;
  /** The caller may assign a conversation to somebody else (permission conversations.assign). */
  canAssign: boolean;
}

export interface ConversationsService {
  list(userId: string, shop: ConversationsShop, query: ListConversationsQuery): Promise<ConversationPage>;
  get(userId: string, shop: ConversationsShop, conversationId: string): Promise<ConversationSummary>;
  messages(userId: string, shop: ConversationsShop, conversationId: string, query: ListMessagesQuery): Promise<MessagePage>;
  send(userId: string, shop: ConversationsShop, conversationId: string, body: SendMessageRequest): Promise<SendMessageResult>;
  sendTemplate(userId: string, shop: ConversationsShop, conversationId: string, body: SendWhatsAppTemplateRequest): Promise<SendMessageResult>;
  update(userId: string, shop: ConversationsShop, conversationId: string, body: UpdateConversationRequest, requestId?: string): Promise<ConversationSummary>;
  markRead(userId: string, shop: ConversationsShop, conversationId: string): Promise<ConversationSummary>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, { get: () => () => Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")) });
export const unavailableConversationsService: ConversationsService = unavailable<ConversationsService>();

const notFound = () => new HttpError(404, "conversation_not_found", "Conversation not found");

export const toSummary = (r: ConversationRow): ConversationSummary => ({
  id: r.id,
  customer_id: r.customer_id,
  customer_name: r.customer_name,
  customer_phone: r.customer_phone,
  channel_key: r.channel_key,
  status: r.status,
  ai_mode: r.ai_mode,
  assigned_membership_id: r.assigned_membership_id,
  unread_count: r.unread_count,
  language_code: r.language_code,
  last_message_at: r.last_message_at,
  last_inbound_at: r.last_inbound_at,
  last_message: r.last_message,
  created_at: r.created_at,
});

const toMessage = (r: MessageRow) => ({ ...r });

/**
 * Reading needs conversations.read, a reply or a status change messages.send, assigning to another member conversations.assign
 * (checked in the route and here). A reply is stored as `queued`: delivery belongs to the channel adapters (phases 21 and 22) and
 * this phase starts no outside call. When a member replies the AI steps back (ai_mode `human`) and the thread is marked read:
 * an assumption chosen by Claude, brief item 158.
 */
export function createConversationsService(deps: { tx: TxRunner; repo: ConversationsRepo; outbox?: Pick<Outbox, "enqueue">; templates?: Pick<TemplatesRepo, "get">; billingEnforced?: boolean }): ConversationsService {
  const { tx, repo, outbox, templates, billingEnforced } = deps;

  async function mustGet(q: Queryable, shopId: string, id: string): Promise<ConversationRow> {
    const row = await repo.get(q, shopId, id);
    if (!row) throw notFound();
    return row;
  }

  /**
   * Stores one merchant reply and, on WhatsApp, its send event, in ONE transaction. `prepare` checks what the kind of reply needs and gives
   * its content; it runs before anything is written, so a refused reply leaves no trace.
   */
  const storeReply = async (
    userId: string,
    shop: ConversationsShop,
    conversationId: string,
    clientKey: string,
    prepare: (q: Queryable, conv: ConversationRow) => Promise<{ contentType: "text" | "template"; text: string; templateId?: string; templateParams?: string[] }>,
  ): Promise<SendMessageResult> => {
    const replay = (): Promise<SendMessageResult> =>
      tx.inShopTx(userId, shop.id, async (q) => {
        const found = await repo.findMessageByClientKey(q, shop.id, conversationId, clientKey);
        if (!found) throw notFound();
        return { message: toMessage(found), replayed: true };
      });
    try {
      return await tx.inShopTx(userId, shop.id, async (q) => {
        if (!(await repo.lock(q, shop.id, conversationId))) throw notFound();
        // A request that was already stored answers with that message and changes nothing.
        const earlier = await repo.findMessageByClientKey(q, shop.id, conversationId, clientKey);
        if (earlier) return { message: toMessage(earlier), replayed: true };

        const conv = await mustGet(q, shop.id, conversationId);
        const content = await prepare(q, conv);
        const member = await repo.membershipOf(q, shop.id, userId);
        const message = await repo.insertMessage(q, shop.id, {
          conversationId,
          direction: "out",
          senderType: "merchant",
          senderMembershipId: member?.id ?? null,
          externalMessageId: null,
          clientKey,
          contentType: content.contentType,
          text: content.text,
          mediaId: null,
          languageCode: null,
          deliveryStatus: "queued",
          throttled: false,
          ...(content.templateId ? { templateId: content.templateId, templateParams: content.templateParams ?? [] } : {}),
        });
        const patch: ConversationPatch = { unreadCount: 0 };
        if (conv.ai_mode === "on") patch.aiMode = "human";
        if (conv.status !== "open") patch.status = "open";
        await repo.update(q, shop.id, conversationId, patch);
        // A reply on WhatsApp is sent by the worker (phase 22C). The event is written in THIS transaction, so it exists if and only if the
        // message does, and it carries the id only (never the text). Without an outbox (tests, a process that does not send) the reply stays queued.
        if (outbox && conv.channel_key === "whatsapp") {
          await outbox.enqueue(q, { shopId: shop.id, eventType: WHATSAPP_SEND_EVENT, idempotencyKey: `whatsapp.send:${message.id}`, aggregateType: "message", aggregateId: message.id, threadKey: `conv:${conversationId}`, payload: { messageId: message.id } });
        }
        // Phase 168: the same for a Telegram conversation (sent by the worker through the shop's own bot).
        if (outbox && conv.channel_key === "telegram") {
          await outbox.enqueue(q, { shopId: shop.id, eventType: TELEGRAM_SEND_EVENT, idempotencyKey: `telegram.send:${message.id}`, aggregateType: "message", aggregateId: message.id, threadKey: `conv:${conversationId}`, payload: { messageId: message.id } });
        }
        // Phase 222: Messenger and Instagram.
        if (outbox && (conv.channel_key === "messenger" || conv.channel_key === "instagram")) {
          await outbox.enqueue(q, { shopId: shop.id, eventType: META_SEND_EVENT, idempotencyKey: `meta.send:${message.id}`, aggregateType: "message", aggregateId: message.id, threadKey: `conv:${conversationId}`, payload: { messageId: message.id } });
        }
        // Phase 206: a merchant reply on an email conversation. AI replies are deliberately not sent by email.
        if (outbox && conv.channel_key === "email") {
          await outbox.enqueue(q, { shopId: shop.id, eventType: EMAIL_SEND_EVENT, idempotencyKey: `email.send:${message.id}`, aggregateType: "message", aggregateId: message.id, threadKey: `conv:${conversationId}`, payload: { messageId: message.id } });
        }
        return { message: toMessage(message), replayed: false };
      });
    } catch (err) {
      // Two presses of Send at the same moment: the database let one in. The other answers as a repeat.
      if (err instanceof DuplicateMessageError && err.which === "client") return replay();
      if (err instanceof UsageRefused) throw new HttpError(402, "plan_limit_reached", "Your plan limit is used up");
      throw err;
    }
  };

  return {
    list: (userId, shop, query) =>
      tx.inShopTx(userId, shop.id, async (q) => {
        const { rows, total } = await repo.list(q, shop.id, {
          ...(query.status ? { status: query.status } : {}),
          ...(query.assigned_membership_id ? { assignedMembershipId: query.assigned_membership_id } : {}),
          ...(query.unassigned !== undefined ? { unassigned: query.unassigned } : {}),
          ...(query.unread !== undefined ? { unread: query.unread } : {}),
          ...(query.q ? { search: query.q } : {}),
          limit: query.limit,
          offset: query.offset,
        });
        return { conversations: rows.map(toSummary), total, limit: query.limit, offset: query.offset };
      }),

    get: (userId, shop, conversationId) => tx.inShopTx(userId, shop.id, async (q) => toSummary(await mustGet(q, shop.id, conversationId))),

    messages: (userId, shop, conversationId, query) =>
      tx.inShopTx(userId, shop.id, async (q) => {
        await mustGet(q, shop.id, conversationId);
        const rows = await repo.listMessages(q, shop.id, conversationId, query.before ?? null, query.limit);
        if (rows === "bad_cursor") throw new HttpError(422, "validation_error", "Validation failed", undefined, {}, [{ path: "before", message: "Unknown message" }]);
        const page = rows.slice(0, query.limit);
        const more = rows.length > query.limit;
        const last = page[page.length - 1];
        return { messages: page.map(toMessage), next_before: more && last ? last.id : null };
      }),

    send: (userId, shop, conversationId, body) =>
      storeReply(userId, shop, conversationId, body.idempotency_key, () => Promise.resolve({ contentType: "text" as const, text: body.text })),

    // Phase 22D: an approved WhatsApp template to the customer of a WhatsApp conversation (allowed also outside the 24 hour window).
    sendTemplate: (userId, shop, conversationId, body) =>
      storeReply(userId, shop, conversationId, body.idempotency_key, async (q, conv) => {
        if (!templates) throw new HttpError(503, "whatsapp_not_configured", "WhatsApp templates are not available");
        if (conv.channel_key !== "whatsapp") throw new HttpError(409, "whatsapp_template_wrong_channel", "Templates are only for WhatsApp conversations");
        const t = await templates.get(q, shop.id, body.template_id);
        if (!t) throw new HttpError(404, "whatsapp_template_not_found", "Template not found");
        if (t.status !== "approved") throw new HttpError(409, "whatsapp_template_not_approved", "This template is not approved");
        if (t.integration_account_id !== conv.integration_account_id) throw new HttpError(409, "whatsapp_template_other_number", "This template belongs to another number");
        const n = templateVariableCount(t.body);
        if (n === null || body.params.length !== n) throw new HttpError(422, "validation_error", "Validation failed", undefined, {}, [{ path: "params", message: "one value per placeholder" }]);
        // Phase 229: the throw rolls the whole reply back.
        if (billingEnforced) await consumeUsage(q, { shopId: shop.id, meter: "template_message", quantity: 1, key: `template:${conversationId}:${body.idempotency_key}` });
        return { contentType: "template" as const, text: renderTemplate(t.body, body.params), templateId: t.id, templateParams: body.params };
      }),

    update: (userId, shop, conversationId, body, requestId) =>
      tx.inShopTx(userId, shop.id, async (q) => {
        if (!(await repo.lock(q, shop.id, conversationId))) throw notFound();
        const before = await mustGet(q, shop.id, conversationId);
        const patch: ConversationPatch = {};
        const changed: string[] = [];
        if (body.status !== undefined && body.status !== before.status) { patch.status = body.status; changed.push("status"); }
        if (body.ai_mode !== undefined && body.ai_mode !== before.ai_mode) { patch.aiMode = body.ai_mode; changed.push("ai_mode"); }

        if (body.assigned_membership_id !== undefined) {
          const me = await repo.membershipOf(q, shop.id, userId);
          const target = body.assigned_membership_id === "me" ? (me?.id ?? null) : body.assigned_membership_id;
          if (body.assigned_membership_id === "me" && target === null) throw new HttpError(403, "forbidden", "You are not an active member of this shop");
          const toSelf = target !== null && target === me?.id;
          const fromSelf = before.assigned_membership_id !== null && before.assigned_membership_id === me?.id;
          // Taking a conversation for yourself, or handing back your own, is a normal part of the work. Anything else is the manager's job.
          if (!shop.canAssign && !toSelf && !(target === null && fromSelf)) throw new HttpError(403, "forbidden", "Missing permission");
          if (target !== null && !(await repo.canHandle(q, shop.id, target))) {
            throw new HttpError(422, "assignee_not_allowed", "This member cannot handle conversations", undefined, {}, [{ path: "assigned_membership_id", message: "Not an active member who may read conversations" }]);
          }
          if (target !== before.assigned_membership_id) { patch.assignedMembershipId = target; changed.push("assigned_membership_id"); }
        }

        if (changed.length > 0) {
          await repo.update(q, shop.id, conversationId, patch);
          await writeAudit(q, {
            shopId: shop.id,
            actor: { type: "user", id: userId },
            action: "conversation.update",
            entityType: "conversation",
            entityId: conversationId,
            before: { status: before.status, ai_mode: before.ai_mode, assigned_membership_id: before.assigned_membership_id },
            after: {
              status: patch.status ?? before.status,
              ai_mode: patch.aiMode ?? before.ai_mode,
              assigned_membership_id: patch.assignedMembershipId !== undefined ? patch.assignedMembershipId : before.assigned_membership_id,
            },
            ...(requestId ? { requestId } : {}),
          });
        }
        return toSummary(await mustGet(q, shop.id, conversationId));
      }),

    markRead: (userId, shop, conversationId) =>
      tx.inShopTx(userId, shop.id, async (q) => {
        await mustGet(q, shop.id, conversationId);
        await repo.update(q, shop.id, conversationId, { unreadCount: 0 });
        return toSummary(await mustGet(q, shop.id, conversationId));
      }),
  };
}
