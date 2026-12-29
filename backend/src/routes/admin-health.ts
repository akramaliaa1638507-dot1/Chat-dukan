import { Router } from "express";
import type { RequestHandler } from "express";
import { adminHealthSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import type { AdminHealthService } from "../modules/platform-admin/health.js";

/** Mounted at /v1/admin/health (phase 254). The database decides who may. */
export function adminHealthRouter(service: AdminHealthService, limits: { settings: RequestHandler }): Router {
  const router = Router();
  router.get("/checks", limits.settings, async (req, res) => {
    res.json(adminHealthSchema.parse(await service.checks(getAuth(req).userId)));
  });
  return router;
}
