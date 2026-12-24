import { Router } from "express";
import type { Request, RequestHandler } from "express";
import {
  createWhatsAppTemplateRequestSchema,
  sendMessageResultSchema,
  sendWhatsAppTemplateRequestSchema,
  whatsAppTemplatesSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { ConversationsService } from "../modules/conversations/service.js";
import type { WhatsAppTemplatesService } from "../modules/whatsapp-templates/service.js";
import { HttpError } from "../problem.js";

/**
 * Mounted at /v1/shops/:shopId/whatsapp (next to the connection routes). The three template routes need integrations.manage; listing the approved
 * templates and sending a template to a customer need messages.send. The shop comes from the verified membership. Bodies are strict: a shop id, a status or a
 * token in a body is refused.
 */
export function whatsAppTemplatesRouter(
  identity: IdentityStore,
  templates: WhatsAppTemplatesService,
  conversations: ConversationsService,
  limits: { shop: RequestHandler; settings: RequestHandler; conversations: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });
  const shopOf = (req: Request): { id: string } => ({ id: getShop(req).id });
  const invalid = (issues: { path: PropertyKey[]; message: string }[]): HttpError =>
    new HttpError(
      422,
      "validation_error",
      "Validation failed",
      undefined,
      {},
      issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })),
    );

  router.get(
    "/templates",
    requireShop(identity, "integrations.manage"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      res.json(
        whatsAppTemplatesSchema.parse(await templates.list(getAuth(req).userId, shopOf(req))),
      );
    },
  );

  // Phase 22E: the picker in the inbox is used by staff who send messages, who need not manage integrations. Approved templates only.
  router.get(
    "/templates/approved",
    requireShop(identity, "messages.send"),
    limits.shop,
    limits.conversations,
    async (req, res) => {
      res.json(
        whatsAppTemplatesSchema.parse(
          await templates.listApproved(getAuth(req).userId, shopOf(req)),
        ),
      );
    },
  );

  router.post(
    "/templates",
    requireShop(identity, "integrations.manage"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      const parsed = createWhatsAppTemplateRequestSchema.safeParse(req.body);
      if (!parsed.success) throw invalid(parsed.error.issues);
      res
        .status(201)
        .json(
          whatsAppTemplatesSchema.parse(
            await templates.create(getAuth(req).userId, shopOf(req), parsed.data, req.requestId),
          ),
        );
    },
  );

  router.post(
    "/templates/sync",
    requireShop(identity, "integrations.manage"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      res.json(
        whatsAppTemplatesSchema.parse(await templates.sync(getAuth(req).userId, shopOf(req))),
      );
    },
  );

  router.post(
    "/conversations/:conversationId/template",
    requireShop(identity, "messages.send"),
    limits.shop,
    limits.conversations,
    async (req, res) => {
      const parsed = sendWhatsAppTemplateRequestSchema.safeParse(req.body);
      if (!parsed.success) throw invalid(parsed.error.issues);
      const shop = getShop(req);
      const result = sendMessageResultSchema.parse(
        await conversations.sendTemplate(
          getAuth(req).userId,
          { id: shop.id, canAssign: shop.permissions.includes("conversations.assign") },
          String(req.params["conversationId"]),
          parsed.data,
        ),
      );
      res.status(result.replayed ? 200 : 201).json(result);
    },
  );

  return router;
}
