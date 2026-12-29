import { Router } from "express";
import type { RequestHandler } from "express";
import { adminBillingResultSchema, adminDeadJobListSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import type { AdminJobsService } from "../modules/platform-admin/jobs.js";

/** Mounted at /v1/admin/jobs (phase 251). The database decides who may. */
export function adminJobsRouter(service: AdminJobsService, limits: { settings: RequestHandler }): Router {
  const router = Router();
  router.get("/dead", limits.settings, async (req, res) => {
    res.json(adminDeadJobListSchema.parse(await service.dead(getAuth(req).userId)));
  });
  router.post("/retry", limits.settings, async (req, res) => {
    await service.retry(getAuth(req).userId, req.body);
    res.json(adminBillingResultSchema.parse({ saved: true }));
  });
  return router;
}
