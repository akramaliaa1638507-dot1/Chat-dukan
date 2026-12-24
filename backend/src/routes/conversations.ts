import { Router } from "express";
import type { Request, RequestHandler } from "express";
import {
  conversationPageSchema,
  conversationSummarySchema,
  listConversationsQuerySchema,
  listMessagesQuerySchema,
  messagePageSchema,
  sendMessageRequestSchema,
  sendMessageResultSchema,
  updateConversationRequestSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { ConversationsService, ConversationsShop } from "../modules/conversations/service.js";
import { HttpError } from "../problem.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parse<T>(
  schema: {
    safeParse(
      v: unknown,
    ):
      | { success: true; data: T }
      | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
  },
  value: unknown,
): T {
  const r = schema.safeParse(value);
  if (!r.success) {
    throw new HttpError(
      422,
      "validation_error",
      "Validation failed",
      undefined,
      {},
      r.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })),
    );
  }
  return r.data;
}

/**
 * Mounted at /v1/shops/:shopId/conversations (the unified inbox). Reading and marking read need conversations.read; a reply or a
 * status or AI-mode change needs messages.send; handing a conversation to ANOTHER member needs conversations.assign (checked in the
 * service, because the same PATCH may also change only the status). A reply is stored as queued: sending it out belongs to the
 * channel adapters of phases 21 and 22. The shop comes from the verified membership.
 */
export function conversationsRouter(
  identity: IdentityStore,
  conversations: ConversationsService,
  limits: { shop: RequestHandler; conversations: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });

  const shopOf = (req: Request): ConversationsShop => {
    const s = getShop(req);
    return { id: s.id, canAssign: s.permissions.includes("conversations.assign") };
  };
  const conversationId = (req: Request): string => {
    const id = String(req.params["conversationId"]);
    if (!UUID.test(id))
      throw new HttpError(404, "conversation_not_found", "Conversation not found");
    return id;
  };

  router.get(
    "/",
    requireShop(identity, "conversations.read"),
    limits.shop,
    limits.conversations,
    async (req, res) => {
      const query = parse(listConversationsQuerySchema, req.query);
      res.json(
        conversationPageSchema.parse(
          await conversations.list(getAuth(req).userId, shopOf(req), query),
        ),
      );
    },
  );

  router.get(
    "/:conversationId",
    requireShop(identity, "conversations.read"),
    limits.shop,
    limits.conversations,
    async (req, res) => {
      const id = conversationId(req);
      res.json(
        conversationSummarySchema.parse(
          await conversations.get(getAuth(req).userId, shopOf(req), id),
        ),
      );
    },
  );

  router.get(
    "/:conversationId/messages",
    requireShop(identity, "conversations.read"),
    limits.shop,
    limits.conversations,
    async (req, res) => {
      const id = conversationId(req);
      const query = parse(listMessagesQuerySchema, req.query);
      res.json(
        messagePageSchema.parse(
          await conversations.messages(getAuth(req).userId, shopOf(req), id, query),
        ),
      );
    },
  );

  router.post(
    "/:conversationId/messages",
    requireShop(identity, "messages.send"),
    limits.shop,
    limits.conversations,
    async (req, res) => {
      const id = conversationId(req);
      const body = parse(sendMessageRequestSchema, req.body);
      const result = sendMessageResultSchema.parse(
        await conversations.send(getAuth(req).userId, shopOf(req), id, body),
      );
      res.status(result.replayed ? 200 : 201).json(result);
    },
  );

  router.patch(
    "/:conversationId",
    requireShop(identity, "messages.send"),
    limits.shop,
    limits.conversations,
    async (req, res) => {
      const id = conversationId(req);
      const body = parse(updateConversationRequestSchema, req.body);
      res.json(
        conversationSummarySchema.parse(
          await conversations.update(getAuth(req).userId, shopOf(req), id, body, req.requestId),
        ),
      );
    },
  );

  router.post(
    "/:conversationId/read",
    requireShop(identity, "conversations.read"),
    limits.shop,
    limits.conversations,
    async (req, res) => {
      const id = conversationId(req);
      res.json(
        conversationSummarySchema.parse(
          await conversations.markRead(getAuth(req).userId, shopOf(req), id),
        ),
      );
    },
  );

  return router;
}
