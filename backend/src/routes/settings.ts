import { Router } from "express";
import type { RequestHandler } from "express";
import { settingsResponseSchema, updateSettingsRequestSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { SettingsService, SettingsShop } from "../modules/settings/service.js";
import { HttpError } from "../problem.js";

/**
 * Mounted at /v1/shops/:shopId/settings. Any member may read (shop.read); changing needs settings.write. The facts about
 * the shop (country, status, currency) come from the verified membership. The business country is never accepted.
 */
export function settingsRouter(
  identity: IdentityStore,
  settings: SettingsService,
  limits: { shop: RequestHandler; settings: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });

  const shopOf = (req: Parameters<typeof getShop>[0]): SettingsShop => {
    const s = getShop(req);
    return {
      id: s.id,
      name: s.name,
      status: s.status,
      country: s.business_country,
      language: s.default_language,
      currency: s.default_currency,
      timezone: s.timezone,
    };
  };

  router.get(
    "/",
    requireShop(identity, "shop.read"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      res.json(settingsResponseSchema.parse(await settings.get(getAuth(req).userId, shopOf(req))));
    },
  );

  router.patch(
    "/",
    requireShop(identity, "settings.write"),
    limits.shop,
    limits.settings,
    async (req, res) => {
      const parsed = updateSettingsRequestSchema.safeParse(req.body);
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
      res.json(
        settingsResponseSchema.parse(
          await settings.update(getAuth(req).userId, shopOf(req), parsed.data, req.requestId),
        ),
      );
    },
  );

  return router;
}
