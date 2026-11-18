import { Router } from "express";
import type { Request, RequestHandler } from "express";
import {
  publicChatConfigSchema,
  publicChatMessagesSchema,
  publicChatSendRequestSchema,
  publicChatSentSchema,
  publicChatSessionSchema,
} from "@chatdukan/shared";
import type { PublicWebChatService } from "../modules/web-chat/service.js";
import { HttpError } from "../problem.js";

/**
 * Mounted at /v1/public/chat, BEFORE the signed-in router (app.ts): no Supabase token, profile or membership is looked at, and a header
 * that names a shop is ignored. The visitor of a merchant's website proves themselves with a signed visitor token in the Authorization
 * header (issued by POST /:slug/session, bound to one shop). Built narrowly, like the public catalog:
 *  - the only input that picks a shop is the slug in the link (never a shop id); the shop must be active with its widget turned on;
 *  - an unknown slug, a widget that is off and a suspended shop all give the same 404;
 *  - every answer is parsed through an allow list schema (no shop id, customer id or internal status);
 *  - opening and polling are limited per client network (limits.publicWebChat), sending more strictly (limits.publicWebChatSend), and the
 *    service adds a cap per shop.
 * A body is checked BEFORE the shop is looked up, so a bad body answers the same for every slug.
 */
export function publicWebChatRouter(
  chat: PublicWebChatService,
  limits: { publicWebChat: RequestHandler; publicWebChatSend: RequestHandler },
): Router {
  const router = Router();
  const tokenOf = (req: Request): string | undefined =>
    /^Bearer (\S+)$/.exec(req.header("authorization") ?? "")?.[1];

  router.get("/:slug/config", limits.publicWebChat, async (req, res) => {
    res.json(publicChatConfigSchema.parse(await chat.config(String(req.params["slug"]))));
  });

  router.post("/:slug/session", limits.publicWebChat, async (req, res) => {
    res.json(publicChatSessionSchema.parse(await chat.session(String(req.params["slug"]))));
  });

  router.post("/:slug/messages", limits.publicWebChatSend, async (req, res) => {
    const parsed = publicChatSendRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(
        422,
        "validation_error",
        "Validation failed",
        undefined,
        {},
        parsed.error.issues.map((i) => ({
          path: i.path.map(String).join("."),
          message: i.message,
        })),
      );
    }
    res.json(
      publicChatSentSchema.parse(
        await chat.send(String(req.params["slug"]), tokenOf(req), parsed.data),
      ),
    );
  });

  router.get("/:slug/messages", limits.publicWebChat, async (req, res) => {
    res.json(
      publicChatMessagesSchema.parse(await chat.messages(String(req.params["slug"]), tokenOf(req))),
    );
  });

  return router;
}
