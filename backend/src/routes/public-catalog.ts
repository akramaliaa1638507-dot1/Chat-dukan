import { Router } from "express";
import type { RequestHandler } from "express";
import { publicCatalogPageSchema, publicCatalogQuerySchema } from "@chatdukan/shared";
import type { PublicCatalogService } from "../modules/public-catalog/service.js";
import { HttpError } from "../problem.js";

/**
 * Mounted at /v1/public/catalog, BEFORE the signed-in router (app.ts), so no token, profile or membership is looked at. A header
 * such as Authorization or X-Shop-Id is simply ignored.
 *
 * This is the one door that shows a shop's data to a person who is not a member, so it is built narrowly:
 *  - the only input that picks a shop is the slug in the link (never a shop id), and the shop it finds must be active with its page
 *    turned on by a person with catalog.write;
 *  - an unknown slug, a page that is off and a suspended shop all give the same 404 (no way to learn which shops exist);
 *  - the answer is parsed through an allow list schema (no shop id, SKU, stock numbers or authors), so a new column cannot leak;
 *  - it is limited per client network (limits.publicCatalog) on top of the global per-IP limit.
 */
export function publicCatalogRouter(
  catalog: PublicCatalogService,
  limits: { publicCatalog: RequestHandler },
): Router {
  const router = Router();

  router.get("/:slug", limits.publicCatalog, async (req, res) => {
    const slug = String(req.params["slug"]);
    // The query is checked before the shop is looked up, so a bad query answers the same for every slug (not an oracle).
    const parsed = publicCatalogQuerySchema.safeParse(req.query);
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
    res.json(publicCatalogPageSchema.parse(await catalog.page(slug, parsed.data)));
  });

  return router;
}
