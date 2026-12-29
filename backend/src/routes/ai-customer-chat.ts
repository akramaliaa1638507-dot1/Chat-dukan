import { Router } from "express";
import type { RequestHandler } from "express";
import { customerChatSchema, setCustomerChatSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { CustomerChatService } from "../modules/ai/setup/customer-chat.js";
import { HttpError } from "../problem.js";

/** Mounted at /v1/shops/:shopId/ai/customer-chat (phase 264). AI replies to customers, on or off. Needs `ai.manage`. */
export function aiCustomerChatRouter(identity: IdentityStore, chat: CustomerChatService, limits: { shop: RequestHandler; settings: RequestHandler }): Router {
  const router = Router({ mergeParams: true });

  router.get("/", requireShop(identity, "ai.manage"), limits.shop, limits.settings, async (req, res) => {
    res.json(customerChatSchema.parse(await chat.get(getAuth(req).userId, getShop(req).id)));
  });

  router.put("/", requireShop(identity, "ai.manage"), limits.shop, limits.settings, async (req, res) => {
    const body = setCustomerChatSchema.safeParse(req.body);
    if (!body.success) throw new HttpError(422, "validation_error", "Validation failed");
    res.json(customerChatSchema.parse(await chat.set(getAuth(req).userId, getShop(req).id, body.data.enabled, req.requestId)));
  });

  return router;
}
