import { Router } from "express";
import type { RequestHandler } from "express";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { MediaLinkService } from "../modules/media/link.js";
import { HttpError } from "../problem.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Mounted at /v1/shops/:shopId/conversations next to the inbox routes (phase 22F-2). One route: a short-lived link to the file of one
 * message. It is a POST because every call makes a new link; it needs conversations.read like reading the message itself. The shop
 * comes from the verified membership; the database transaction of that shop decides whether the message exists.
 */
export function messageMediaRouter(
  identity: IdentityStore,
  media: MediaLinkService,
  limits: { shop: RequestHandler; conversations: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });

  router.post(
    "/:conversationId/messages/:messageId/media-link",
    requireShop(identity, "conversations.read"),
    limits.shop,
    limits.conversations,
    async (req, res) => {
      const conversationId = String(req.params["conversationId"]);
      const messageId = String(req.params["messageId"]);
      if (!UUID.test(conversationId) || !UUID.test(messageId))
        throw new HttpError(404, "media_not_found", "File not found");
      res.json(await media.link(getAuth(req).userId, getShop(req).id, conversationId, messageId));
    },
  );

  return router;
}
