import { Router } from "express";
import type { Request, RequestHandler } from "express";
import { connectWhatsAppRequestSchema, whatsAppConnectionStateSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { WhatsAppConnectionService } from "../modules/whatsapp-connection/service.js";
import { HttpError } from "../problem.js";

/**
 * Mounted at /v1/shops/:shopId/whatsapp. Both routes need integrations.manage. The shop comes from the verified membership; a shop id in
 * the body is refused by the strict schema. The answer never contains the token (the service never has it to give).
 */
export function whatsAppConnectionRouter(
  identity: IdentityStore,
  service: WhatsAppConnectionService,
  limits: { shop: RequestHandler; settings: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });
  const shopOf = (req: Request): { id: string } => ({ id: getShop(req).id });

  router.get(
    "/",
    requireShop(identity, "integrations.manage"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      res.json(
        whatsAppConnectionStateSchema.parse(await service.state(getAuth(req).userId, shopOf(req))),
      );
    },
  );

  router.post(
    "/connect",
    requireShop(identity, "integrations.manage"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      const parsed = connectWhatsAppRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new HttpError(
          422,
          "validation_error",
          "Validation failed",
          undefined,
          {},
          parsed.error.issues.map((i) => ({
            path: i.path.map(String).join("."),
            message: i.message,
          })),
        );
      }
      res.setHeader("Cache-Control", "no-store");
      res.json(
        whatsAppConnectionStateSchema.parse(
          await service.connect(getAuth(req).userId, shopOf(req), parsed.data, req.requestId),
        ),
      );
    },
  );

  return router;
}
