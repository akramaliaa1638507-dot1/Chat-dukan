import type {
  ConversationPage,
  ConversationSummary,
  ListConversationsQuery,
  ListMessagesQuery,
  MessagePage,
  SendMessageRequest,
  SendMessageResult,
  UpdateConversationRequest,
} from "@chatdukan/shared";
import { writeAudit } from "../../audit/audit-log.js";
import type { Queryable, TxRunner } from "../../db/pool.js";
import type { Outbox } from "../../jobs/outbox.js";
import { HttpError } from "../../problem.js";
import { WHATSAPP_SEND_EVENT } from "../whatsapp/events.js";
import { DuplicateMessageError } from "./repo.js";
import type { ConversationPatch, ConversationRow, ConversationsRepo, MessageRow } from "./repo.js";

/** Facts about the shop and the caller, from the verified membership (never from the client). */
export interface ConversationsShop {
  id: string;
  /** The caller may assign a conversation to somebody else (permission conversations.assign). */
  canAssign: boolean;
}

export interface ConversationsService {
  list(
    userId: string,
    shop: ConversationsShop,
    query: ListConversationsQuery,
  ): Promise<ConversationPage>;
  get(
    userId: string,
    shop: ConversationsShop,
    conversationId: string,
  ): Promise<ConversationSummary>;
  messages(
    userId: string,
    shop: ConversationsShop,
    conversationId: string,
    query: ListMessagesQuery,
  ): Promise<MessagePage>;
  send(
    userId: string,
    shop: ConversationsShop,
    conversationId: string,
    body: SendMessageRequest,
  ): Promise<SendMessageResult>;
  update(
    userId: string,
    shop: ConversationsShop,
    conversationId: string,
    body: UpdateConversationRequest,
    requestId?: string,
  ): Promise<ConversationSummary>;
  markRead(
    userId: string,
    shop: ConversationsShop,
    conversationId: string,
  ): Promise<ConversationSummary>;
}

const unavailable = <T extends object>(): T =>
  new Proxy({} as T, {
    get: () => () =>
      Promise.reject(new HttpError(503, "database_unavailable", "Database is not configured")),
  });
export const unavailableConversationsService: ConversationsService =
  unavailable<ConversationsService>();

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
export function createConversationsService(deps: {
  tx: TxRunner;
  repo: ConversationsRepo;
  outbox?: Pick<Outbox, "enqueue">;
}): ConversationsService {
  const { tx, repo, outbox } = deps;

  async function mustGet(q: Queryable, shopId: string, id: string): Promise<ConversationRow> {
    const row = await repo.get(q, shopId, id);
    if (!row) throw notFound();
    return row;
  }

  return {
    list: (userId, shop, query) =>
      tx.inShopTx(userId, shop.id, async (q) => {
        const { rows, total } = await repo.list(q, shop.id, {
          ...(query.status ? { status: query.status } : {}),
          ...(query.assigned_membership_id
            ? { assignedMembershipId: query.assigned_membership_id }
            : {}),
          ...(query.unassigned !== undefined ? { unassigned: query.unassigned } : {}),
          ...(query.unread !== undefined ? { unread: query.unread } : {}),
          ...(query.q ? { search: query.q } : {}),
          limit: query.limit,
          offset: query.offset,
        });
        return {
          conversations: rows.map(toSummary),
          total,
          limit: query.limit,
          offset: query.offset,
        };
      }),

    get: (userId, shop, conversationId) =>
      tx.inShopTx(userId, shop.id, async (q) =>
        toSummary(await mustGet(q, shop.id, conversationId)),
      ),

    messages: (userId, shop, conversationId, query) =>
      tx.inShopTx(userId, shop.id, async (q) => {
        await mustGet(q, shop.id, conversationId);
        const rows = await repo.listMessages(
          q,
          shop.id,
          conversationId,
          query.before ?? null,
          query.limit,
        );
        if (rows === "bad_cursor")
          throw new HttpError(422, "validation_error", "Validation failed", undefined, {}, [
            { path: "before", message: "Unknown message" },
          ]);
        const page = rows.slice(0, query.limit);
        const more = rows.length > query.limit;
        const last = page[page.length - 1];
        return { messages: page.map(toMessage), next_before: more && last ? last.id : null };
      }),

    async send(userId, shop, conversationId, body) {
      const replay = (): Promise<SendMessageResult> =>
        tx.inShopTx(userId, shop.id, async (q) => {
          const found = await repo.findMessageByClientKey(
            q,
            shop.id,
            conversationId,
            body.idempotency_key,
          );
          if (!found) throw notFound();
          return { message: toMessage(found), replayed: true };
        });
      try {
        return await tx.inShopTx(userId, shop.id, async (q) => {
          if (!(await repo.lock(q, shop.id, conversationId))) throw notFound();
          // A request that was already stored answers with that message and changes nothing.
          const earlier = await repo.findMessageByClientKey(
            q,
            shop.id,
            conversationId,
            body.idempotency_key,
          );
          if (earlier) return { message: toMessage(earlier), replayed: true };

          const member = await repo.membershipOf(q, shop.id, userId);
          const message = await repo.insertMessage(q, shop.id, {
            conversationId,
            direction: "out",
            senderType: "merchant",
            senderMembershipId: member?.id ?? null,
            externalMessageId: null,
            clientKey: body.idempotency_key,
            contentType: "text",
            text: body.text,
            mediaId: null,
            languageCode: null,
            deliveryStatus: "queued",
            throttled: false,
          });
          const conv = await mustGet(q, shop.id, conversationId);
          const patch: ConversationPatch = { unreadCount: 0 };
          if (conv.ai_mode === "on") patch.aiMode = "human";
          if (conv.status !== "open") patch.status = "open";
          await repo.update(q, shop.id, conversationId, patch);
          // A reply on WhatsApp is sent by the worker (phase 22C). The event is written in THIS transaction, so it exists if and only if the
          // message does, and it carries the id only (never the text). Without an outbox (tests, a process that does not send) the reply stays queued.
          if (outbox && conv.channel_key === "whatsapp") {
            await outbox.enqueue(q, {
              shopId: shop.id,
              eventType: WHATSAPP_SEND_EVENT,
              idempotencyKey: `whatsapp.send:${message.id}`,
              aggregateType: "message",
              aggregateId: message.id,
              threadKey: `conv:${conversationId}`,
              payload: { messageId: message.id },
            });
          }
          return { message: toMessage(message), replayed: false };
        });
      } catch (err) {
        // Two presses of Send at the same moment: the database let one in. The other answers as a repeat.
        if (err instanceof DuplicateMessageError && err.which === "client") return replay();
        throw err;
      }
    },

    update: (userId, shop, conversationId, body, requestId) =>
      tx.inShopTx(userId, shop.id, async (q) => {
        if (!(await repo.lock(q, shop.id, conversationId))) throw notFound();
        const before = await mustGet(q, shop.id, conversationId);
        const patch: ConversationPatch = {};
        const changed: string[] = [];
        if (body.status !== undefined && body.status !== before.status) {
          patch.status = body.status;
          changed.push("status");
        }
        if (body.ai_mode !== undefined && body.ai_mode !== before.ai_mode) {
          patch.aiMode = body.ai_mode;
          changed.push("ai_mode");
        }

        if (body.assigned_membership_id !== undefined) {
          const me = await repo.membershipOf(q, shop.id, userId);
          const target =
            body.assigned_membership_id === "me" ? (me?.id ?? null) : body.assigned_membership_id;
          if (body.assigned_membership_id === "me" && target === null)
            throw new HttpError(403, "forbidden", "You are not an active member of this shop");
          const toSelf = target !== null && target === me?.id;
          const fromSelf =
            before.assigned_membership_id !== null && before.assigned_membership_id === me?.id;
          // Taking a conversation for yourself, or handing back your own, is a normal part of the work. Anything else is the manager's job.
          if (!shop.canAssign && !toSelf && !(target === null && fromSelf))
            throw new HttpError(403, "forbidden", "Missing permission");
          if (target !== null && !(await repo.canHandle(q, shop.id, target))) {
            throw new HttpError(
              422,
              "assignee_not_allowed",
              "This member cannot handle conversations",
              undefined,
              {},
              [
                {
                  path: "assigned_membership_id",
                  message: "Not an active member who may read conversations",
                },
              ],
            );
          }
          if (target !== before.assigned_membership_id) {
            patch.assignedMembershipId = target;
            changed.push("assigned_membership_id");
          }
        }

        if (changed.length > 0) {
          await repo.update(q, shop.id, conversationId, patch);
          await writeAudit(q, {
            shopId: shop.id,
            actor: { type: "user", id: userId },
            action: "conversation.update",
            entityType: "conversation",
            entityId: conversationId,
            before: {
              status: before.status,
              ai_mode: before.ai_mode,
              assigned_membership_id: before.assigned_membership_id,
            },
            after: {
              status: patch.status ?? before.status,
              ai_mode: patch.aiMode ?? before.ai_mode,
              assigned_membership_id:
                patch.assignedMembershipId !== undefined
                  ? patch.assignedMembershipId
                  : before.assigned_membership_id,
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
