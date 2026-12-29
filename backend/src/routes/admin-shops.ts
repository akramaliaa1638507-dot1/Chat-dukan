import { Router } from "express";
import type { RequestHandler } from "express";
import { adminBillingResultSchema, adminShopStateSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import type { AdminShopsService } from "../modules/platform-admin/shops.js";

/** Mounted at /v1/admin/shops (phase 250). The database decides who may. */
export function adminShopsRouter(service: AdminShopsService, limits: { settings: RequestHandler }): Router {
  const router = Router();
  router.get("/state", limits.settings, async (req, res) => {
    res.json(adminShopStateSchema.parse(await service.state(getAuth(req).userId, req.query)));
  });
  router.post("/state", limits.settings, async (req, res) => {
    await service.setSuspended(getAuth(req).userId, req.body);
    res.json(adminBillingResultSchema.parse({ saved: true }));
  });
  return router;
}
