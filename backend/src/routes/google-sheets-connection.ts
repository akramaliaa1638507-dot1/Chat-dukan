import { Router } from "express";
import type { Request, RequestHandler } from "express";
import { googleSheetsCompleteRequestSchema, googleSheetsConnectionStateSchema, googleSheetsStartResponseSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import type { ChannelGate } from "../modules/feature-flags/channel-gate.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { GoogleSheetsConnectionService } from "../modules/google-sheets/connection.js";
import { HttpError } from "../problem.js";

/** Mounted at /v1/shops/:shopId/google-sheets (phase 200). Every route needs integrations.manage. */
export function googleSheetsConnectionRouter(identity: IdentityStore, service: GoogleSheetsConnectionService, limits: { shop: RequestHandler; settings: RequestHandler }, gate?: ChannelGate): Router {
  const router = Router({ mergeParams: true });
  const shopOf = (req: Request): { id: string } => ({ id: getShop(req).id });
  const guard = [requireShop(identity, "integrations.manage"), limits.shop, limits.settings] as const;

  router.get("/", ...guard, async (req, res) => {
    res.json(googleSheetsConnectionStateSchema.parse(await service.state(getAuth(req).userId, shopOf(req))));
  });

  router.post("/start", ...guard, async (req, res) => {
    if (gate && !(await gate.isOn(shopOf(req).id, "google_sheets"))) throw new HttpError(409, "channel_off", "Google Sheets is switched off for now");
    res.setHeader("Cache-Control", "no-store");
    res.json(googleSheetsStartResponseSchema.parse(await service.start(getAuth(req).userId, shopOf(req))));
  });

  router.post("/complete", ...guard, async (req, res) => {
    if (gate && !(await gate.isOn(shopOf(req).id, "google_sheets"))) throw new HttpError(409, "channel_off", "Google Sheets is switched off for now");
    res.setHeader("Cache-Control", "no-store");
    const parsed = googleSheetsCompleteRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(422, "validation_error", "Validation failed", undefined, {}, parsed.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })));
    }
    res.json(googleSheetsConnectionStateSchema.parse(await service.complete(getAuth(req).userId, shopOf(req), parsed.data, req.requestId)));
  });

  router.post("/disconnect", ...guard, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(googleSheetsConnectionStateSchema.parse(await service.disconnect(getAuth(req).userId, shopOf(req), req.requestId)));
  });

  return router;
}
