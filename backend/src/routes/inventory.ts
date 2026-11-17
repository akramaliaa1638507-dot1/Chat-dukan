import { Router } from "express";
import type { Request, RequestHandler } from "express";
import {
  adjustStockRequestSchema,
  adjustStockResultSchema,
  inventoryPageSchema,
  listInventoryQuerySchema,
  listMovementsQuerySchema,
  movementPageSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { InventoryService, InventoryShop } from "../modules/inventory/service.js";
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
 * Mounted at /v1/shops/:shopId/inventory. Reading needs inventory.read, a change inventory.adjust. The shop comes from the
 * verified membership; a shop id in the body is refused by the strict schemas. Reservations have no route on purpose: the order
 * service and the expiry job call the stock operations directly (backend/src/modules/inventory/stock.ts).
 */
export function inventoryRouter(
  identity: IdentityStore,
  inventory: InventoryService,
  limits: { shop: RequestHandler; catalog: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });

  const shopOf = (req: Request): InventoryShop => ({ id: getShop(req).id });
  const variantId = (req: Request): string => {
    const id = String(req.params["variantId"]);
    if (!UUID.test(id)) throw new HttpError(404, "variant_not_found", "Variant not found");
    return id;
  };

  router.get(
    "/",
    requireShop(identity, "inventory.read"),
    limits.shop,
    limits.catalog,
    async (req, res) => {
      const query = parse(listInventoryQuerySchema, req.query);
      res.json(
        inventoryPageSchema.parse(await inventory.list(getAuth(req).userId, shopOf(req), query)),
      );
    },
  );

  router.post(
    "/adjustments",
    requireShop(identity, "inventory.adjust"),
    limits.shop,
    limits.catalog,
    async (req, res) => {
      const body = parse(adjustStockRequestSchema, req.body);
      res.json(
        adjustStockResultSchema.parse(
          await inventory.adjust(getAuth(req).userId, shopOf(req), body, req.requestId),
        ),
      );
    },
  );

  router.get(
    "/:variantId/movements",
    requireShop(identity, "inventory.read"),
    limits.shop,
    limits.catalog,
    async (req, res) => {
      const id = variantId(req);
      const query = parse(listMovementsQuerySchema, req.query);
      res.json(
        movementPageSchema.parse(
          await inventory.movements(getAuth(req).userId, shopOf(req), id, query),
        ),
      );
    },
  );

  return router;
}
