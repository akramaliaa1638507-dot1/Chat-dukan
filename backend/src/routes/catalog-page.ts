import { Router } from "express";
import type { Request, RequestHandler } from "express";
import { catalogPageStateSchema, setCatalogPageRequestSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { CatalogPageService, CatalogPageShop } from "../modules/public-catalog/service.js";
import { HttpError } from "../problem.js";

/**
 * Mounted at /v1/shops/:shopId/catalog-page. Reading needs catalog.read, turning the page on or off needs catalog.write. The shop
 * comes from the verified membership; a shop id in the body is refused by the strict schema. The database function behind the
 * switch checks the member, the permission, the human actor and the shop status again (migration 14).
 */
export function catalogPageRouter(
  identity: IdentityStore,
  pages: CatalogPageService,
  limits: { shop: RequestHandler; catalog: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });
  const shopOf = (req: Request): CatalogPageShop => ({ id: getShop(req).id });

  router.get(
    "/",
    requireShop(identity, "catalog.read"),
    limits.shop,
    limits.catalog,
    async (req, res) => {
      res.json(catalogPageStateSchema.parse(await pages.get(getAuth(req).userId, shopOf(req))));
    },
  );

  router.put(
    "/",
    requireShop(identity, "catalog.write"),
    limits.shop,
    limits.catalog,
    async (req, res) => {
      const parsed = setCatalogPageRequestSchema.safeParse(req.body);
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
        catalogPageStateSchema.parse(
          await pages.set(getAuth(req).userId, shopOf(req), parsed.data, req.requestId),
        ),
      );
    },
  );

  return router;
}
