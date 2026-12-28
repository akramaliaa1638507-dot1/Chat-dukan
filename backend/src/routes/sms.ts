import { Router } from "express";
import type { RequestHandler } from "express";
import { adminSmsListSchema, smsSettingsRequestSchema, smsSettingsStateSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { SmsSettingsService } from "../modules/sms/settings.js";
import { HttpError } from "../problem.js";

/** Mounted at /v1/shops/:shopId/sms (phase 217). Every route needs integrations.manage. */
export function smsRouter(identity: IdentityStore, service: SmsSettingsService, limits: { shop: RequestHandler; settings: RequestHandler }): Router {
  const router = Router({ mergeParams: true });
  const guard = [requireShop(identity, "integrations.manage"), limits.shop, limits.settings] as const;

  router.get("/", ...guard, async (req, res) => {
    res.json(smsSettingsStateSchema.parse(await service.state(getAuth(req).userId, getShop(req).id)));
  });
  router.post("/", ...guard, async (req, res) => {
    const parsed = smsSettingsRequestSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(422, "validation_error", "Validation failed");
    res.json(smsSettingsStateSchema.parse(await service.save(getAuth(req).userId, getShop(req).id, parsed.data, req.requestId)));
  });
  return router;
}

/** Mounted at /v1/admin/sms (phase 217): our approval. The database decides who may (admin with MFA: support, super_admin). */
export function adminSmsRouter(service: SmsSettingsService, limits: { settings: RequestHandler }): Router {
  const router = Router();
  router.get("/", limits.settings, async (req, res) => {
    res.json(adminSmsListSchema.parse(await service.adminList(getAuth(req).userId)));
  });
  router.post("/", limits.settings, async (req, res) => {
    res.json(adminSmsListSchema.parse(await service.adminSet(getAuth(req).userId, req.body)));
  });
  return router;
}
