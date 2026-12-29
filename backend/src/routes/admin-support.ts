import { Router } from "express";
import type { RequestHandler } from "express";
import { adminSupportViewSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import type { SupportAccessService } from "../modules/support-access/service.js";

/** Mounted at /v1/admin/support (phase 252). POST because every look is logged. */
export function adminSupportRouter(service: SupportAccessService, limits: { settings: RequestHandler }): Router {
  const router = Router();
  router.post("/view", limits.settings, async (req, res) => {
    res.json(adminSupportViewSchema.parse(await service.view(getAuth(req).userId, req.body)));
  });
  return router;
}
