import { Router } from "express";
import type { RequestHandler } from "express";
import {
  categoryDetailSchema,
  categoryListSchema,
  KEY_PATTERN,
  listCategoriesQuerySchema,
  unitListSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import type { CatalogRegistryService } from "../modules/catalog/service.js";
import { HttpError } from "../problem.js";

/**
 * Mounted at /v1/catalog. Reference data (units, categories, attribute definitions): the same for every shop, so it needs a
 * sign-in but no shop. It carries no shop or person data. New categories are rows, so this API never changes for them.
 */
export function catalogRouter(
  registry: CatalogRegistryService,
  limits: { catalog: RequestHandler },
): Router {
  const router = Router();

  router.get("/units", limits.catalog, async (req, res) => {
    res.json(unitListSchema.parse({ units: await registry.units(getAuth(req).userId) }));
  });

  router.get("/categories", limits.catalog, async (req, res) => {
    const parsed = listCategoriesQuerySchema.safeParse(req.query);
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
    res.json(categoryListSchema.parse(await registry.categories(getAuth(req).userId, parsed.data)));
  });

  router.get("/categories/:categoryKey", limits.catalog, async (req, res) => {
    const key = String(req.params["categoryKey"]);
    if (!KEY_PATTERN.test(key))
      throw new HttpError(404, "category_not_found", "Category not found");
    res.json(categoryDetailSchema.parse(await registry.category(getAuth(req).userId, key)));
  });

  return router;
}
