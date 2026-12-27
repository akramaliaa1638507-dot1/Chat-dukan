import { Router } from "express";
import type { RequestHandler } from "express";
import { emailAddressRequestSchema, emailAddressStateSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { EmailAddressService } from "../modules/email/address.js";
import { HttpError } from "../problem.js";

/** Mounted at /v1/shops/:shopId/email-address (phase 209). Every route needs integrations.manage. */
export function emailAddressRouter(identity: IdentityStore, service: EmailAddressService, limits: { shop: RequestHandler; settings: RequestHandler }): Router {
  const router = Router({ mergeParams: true });
  const guard = [requireShop(identity, "integrations.manage"), limits.shop, limits.settings] as const;

  router.get("/", ...guard, async (req, res) => {
    res.json(emailAddressStateSchema.parse(await service.state(getAuth(req).userId, { id: getShop(req).id })));
  });

  router.post("/", ...guard, async (req, res) => {
    const parsed = emailAddressRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(422, "validation_error", "Validation failed", undefined, {}, parsed.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })));
    }
    res.status(201).json(emailAddressStateSchema.parse(await service.create(getAuth(req).userId, { id: getShop(req).id }, parsed.data.local_part, req.requestId)));
  });

  return router;
}
