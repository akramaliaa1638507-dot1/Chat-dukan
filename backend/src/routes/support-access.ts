import { Router } from "express";
import type { RequestHandler } from "express";
import { adminSupportViewSchema, supportAccessRequestSchema, supportAccessStateSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { SupportAccessService } from "../modules/support-access/service.js";
import { HttpError } from "../problem.js";

/** Mounted at /v1/shops/:shopId/support-access (phase 252). */
export function supportAccessRouter(identity: IdentityStore, service: SupportAccessService, limits: { shop: RequestHandler; settings: RequestHandler }): Router {
  const router = Router({ mergeParams: true });
  router.get("/", requireShop(identity, "privacy.manage"), limits.shop, limits.settings, async (req, res) => {
    res.json(supportAccessStateSchema.parse(await service.state(getAuth(req).userId, getShop(req).id)));
  });
  router.put("/", requireShop(identity, "privacy.manage"), limits.shop, limits.settings, async (req, res) => {
    const parsed = supportAccessRequestSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(422, "validation_error", "Validation failed");
    res.json(supportAccessStateSchema.parse(await service.set(getAuth(req).userId, getShop(req).id, parsed.data, req.requestId)));
  });
  return router;
}
