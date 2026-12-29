import { Router } from "express";
import type { RequestHandler } from "express";
import { adminAiSetupSchema, adminBillingResultSchema, adminPromptDetailSchema, adminPromptListSchema, adminPromptSavedSchema, adminPlatformAgentSchema, adminFxRatesSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import type { AdminAiSetupService } from "../modules/platform-admin/ai-setup.js";

/** Mounted at /v1/admin/ai-setup (phase 267). The database decides who may. */
export function adminAiSetupRouter(service: AdminAiSetupService, limits: { settings: RequestHandler }): Router {
  const router = Router();
  const saved = adminBillingResultSchema.parse({ saved: true });
  router.get("/agent", limits.settings, async (req, res) => {
    res.json(adminPlatformAgentSchema.parse(await service.agent(getAuth(req).userId)));
  });
  router.post("/agent", limits.settings, async (req, res) => {
    await service.setAgent(getAuth(req).userId, req.body);
    res.json(saved);
  });
  router.get("/rates", limits.settings, async (req, res) => {
    res.json(adminFxRatesSchema.parse(await service.rates(getAuth(req).userId)));
  });
  router.post("/rates", limits.settings, async (req, res) => {
    await service.setRate(getAuth(req).userId, req.body);
    res.json(saved);
  });
  router.get("/models", limits.settings, async (req, res) => {
    res.json(adminAiSetupSchema.parse(await service.setup(getAuth(req).userId)));
  });
  router.post("/models", limits.settings, async (req, res) => {
    await service.saveModel(getAuth(req).userId, req.body);
    res.json(saved);
  });
  router.post("/routes", limits.settings, async (req, res) => {
    await service.saveRoute(getAuth(req).userId, req.body);
    res.json(saved);
  });
  router.get("/prompts", limits.settings, async (req, res) => {
    res.json(adminPromptListSchema.parse(await service.prompts(getAuth(req).userId)));
  });
  router.post("/prompts", limits.settings, async (req, res) => {
    res.status(201).json(adminPromptSavedSchema.parse(await service.createPrompt(getAuth(req).userId, req.body)));
  });
  router.get("/prompts/:id", limits.settings, async (req, res) => {
    res.json(adminPromptDetailSchema.parse(await service.prompt(getAuth(req).userId, String(req.params["id"]))));
  });
  router.post("/prompts/:id/change", limits.settings, async (req, res) => {
    res.json(adminPromptSavedSchema.parse(await service.changePrompt(getAuth(req).userId, String(req.params["id"]), req.body)));
  });
  return router;
}
