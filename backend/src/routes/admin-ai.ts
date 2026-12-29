import { Router } from "express";
import type { RequestHandler } from "express";
import { adminAiUsageSchema, adminAiRunListSchema, adminAiCompanyBudgetListSchema, adminAiShopSchema, adminAiSwitchListSchema, adminBillingResultSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import type { AdminAiService } from "../modules/platform-admin/ai-controls.js";

/** Mounted at /v1/admin/ai (phase 247). The database decides who may. */
export function adminAiRouter(service: AdminAiService, limits: { settings: RequestHandler }): Router {
  const router = Router();
  const saved = adminBillingResultSchema.parse({ saved: true });
  router.get("/switches", limits.settings, async (req, res) => {
    res.json(adminAiSwitchListSchema.parse(await service.switches(getAuth(req).userId)));
  });
  router.post("/switches", limits.settings, async (req, res) => {
    await service.setSwitch(getAuth(req).userId, req.body);
    res.json(saved);
  });
  router.get("/shop", limits.settings, async (req, res) => {
    res.json(adminAiShopSchema.parse(await service.shop(getAuth(req).userId, req.query)));
  });
  router.post("/hold", limits.settings, async (req, res) => {
    await service.setHold(getAuth(req).userId, req.body);
    res.json(saved);
  });
  router.post("/budget", limits.settings, async (req, res) => {
    await service.setBudget(getAuth(req).userId, req.body);
    res.json(saved);
  });
  router.post("/budget/release", limits.settings, async (req, res) => {
    await service.releaseBudget(getAuth(req).userId, req.body);
    res.json(saved);
  });
  router.get("/company-budget", limits.settings, async (req, res) => {
    res.json(adminAiCompanyBudgetListSchema.parse(await service.companyBudget(getAuth(req).userId)));
  });
  router.post("/company-budget", limits.settings, async (req, res) => {
    await service.setCompanyBudget(getAuth(req).userId, req.body);
    res.json(saved);
  });
  router.get("/runs", limits.settings, async (req, res) => {
    res.json(adminAiRunListSchema.parse(await service.runs(getAuth(req).userId, req.query)));
  });
  router.get("/usage", limits.settings, async (req, res) => {
    res.json(adminAiUsageSchema.parse(await service.usage(getAuth(req).userId, req.query)));
  });
  return router;
}
