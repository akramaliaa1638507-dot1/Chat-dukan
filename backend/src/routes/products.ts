import { Router } from "express";
import type { Request, RequestHandler } from "express";
import {
  createProductRequestSchema,
  createVariantRequestSchema,
  importProductsRequestSchema,
  importResultSchema,
  listProductsQuerySchema,
  productPageSchema,
  productSchema,
  updateProductRequestSchema,
  updateVariantRequestSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { CatalogImportService } from "../modules/catalog/import-service.js";
import type { CatalogService, CatalogShop } from "../modules/catalog/service.js";
import { HttpError } from "../problem.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parse<T>(
  schema: {
    safeParse(
      v: unknown,
    ):
      | { success: true; data: T }
      | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
  },
  value: unknown,
): T {
  const r = schema.safeParse(value);
  if (!r.success) {
    throw new HttpError(
      422,
      "validation_error",
      "Validation failed",
      undefined,
      {},
      r.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })),
    );
  }
  return r.data;
}

/**
 * Mounted at /v1/shops/:shopId/products. Reading needs catalog.read, every change catalog.write. The shop and its currency
 * come from the verified membership; a shop id, currency or status in the body is refused by the strict schemas.
 */
export function productsRouter(
  identity: IdentityStore,
  catalog: CatalogService,
  importer: CatalogImportService,
  limits: { shop: RequestHandler; catalog: RequestHandler; catalogImport: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });

  const shopOf = (req: Request): CatalogShop => {
    const s = getShop(req);
    return { id: s.id, currency: s.default_currency };
  };
  const productId = (req: Request): string => {
    const id = String(req.params["productId"]);
    if (!UUID.test(id)) throw new HttpError(404, "product_not_found", "Product not found");
    return id;
  };
  const variantId = (req: Request): string => {
    const id = String(req.params["variantId"]);
    if (!UUID.test(id)) throw new HttpError(404, "variant_not_found", "Variant not found");
    return id;
  };

  router.get(
    "/",
    requireShop(identity, "catalog.read"),
    limits.shop,
    limits.catalog,
    async (req, res) => {
      const query = parse(listProductsQuerySchema, req.query);
      res.json(
        productPageSchema.parse(await catalog.list(getAuth(req).userId, shopOf(req), query)),
      );
    },
  );

  router.post(
    "/",
    requireShop(identity, "catalog.write"),
    limits.shop,
    limits.catalog,
    async (req, res) => {
      const body = parse(createProductRequestSchema, req.body);
      res
        .status(201)
        .json(
          productSchema.parse(
            await catalog.create(getAuth(req).userId, shopOf(req), body, req.requestId),
          ),
        );
    },
  );

  // One batch of rows from the browser (a CSV or Excel file already read there). dry_run checks only. The same import_id and
  // batch_no sent again returns the stored answer. The body may be larger than other bodies (see app.ts).
  router.post(
    "/import",
    requireShop(identity, "catalog.write"),
    limits.shop,
    limits.catalogImport,
    async (req, res) => {
      const body = parse(importProductsRequestSchema, req.body);
      res.json(
        importResultSchema.parse(
          await importer.run(getAuth(req).userId, shopOf(req), body, req.requestId),
        ),
      );
    },
  );

  router.get(
    "/:productId",
    requireShop(identity, "catalog.read"),
    limits.shop,
    limits.catalog,
    async (req, res) => {
      res.json(
        productSchema.parse(await catalog.get(getAuth(req).userId, shopOf(req), productId(req))),
      );
    },
  );

  router.patch(
    "/:productId",
    requireShop(identity, "catalog.write"),
    limits.shop,
    limits.catalog,
    async (req, res) => {
      const id = productId(req);
      const body = parse(updateProductRequestSchema, req.body);
      res.json(
        productSchema.parse(
          await catalog.update(getAuth(req).userId, shopOf(req), id, body, req.requestId),
        ),
      );
    },
  );

  router.post(
    "/:productId/variants",
    requireShop(identity, "catalog.write"),
    limits.shop,
    limits.catalog,
    async (req, res) => {
      const id = productId(req);
      const body = parse(createVariantRequestSchema, req.body);
      res
        .status(201)
        .json(
          productSchema.parse(
            await catalog.addVariant(getAuth(req).userId, shopOf(req), id, body, req.requestId),
          ),
        );
    },
  );

  router.patch(
    "/:productId/variants/:variantId",
    requireShop(identity, "catalog.write"),
    limits.shop,
    limits.catalog,
    async (req, res) => {
      const pid = productId(req);
      const vid = variantId(req);
      const body = parse(updateVariantRequestSchema, req.body);
      res.json(
        productSchema.parse(
          await catalog.updateVariant(
            getAuth(req).userId,
            shopOf(req),
            pid,
            vid,
            body,
            req.requestId,
          ),
        ),
      );
    },
  );

  return router;
}
