import { Router } from "express";
import type { Request, RequestHandler } from "express";
import {
  createAddressRequestSchema,
  createCustomerRequestSchema,
  customerAddressSchema,
  customerDetailSchema,
  customerPageSchema,
  listCustomersQuerySchema,
  updateAddressRequestSchema,
  updateCustomerRequestSchema,
} from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { CustomersService, CustomersShop } from "../modules/customers/service.js";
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
 * Mounted at /v1/shops/:shopId/customers. Reading needs conversations.read; changing a customer or an address needs messages.send
 * (no separate customer permission exists, brief item 157). The shop comes from the verified membership; a shop id in the body is
 * refused by the strict schemas. There is no route to delete a customer: erasure goes through the privacy routes.
 */
export function customersRouter(
  identity: IdentityStore,
  customers: CustomersService,
  limits: { shop: RequestHandler; customers: RequestHandler },
): Router {
  const router = Router({ mergeParams: true });

  const shopOf = (req: Request): CustomersShop => {
    const s = getShop(req);
    return { id: s.id, country: s.business_country };
  };
  const idParam = (req: Request, name: string, code: string, title: string): string => {
    const id = String(req.params[name]);
    if (!UUID.test(id)) throw new HttpError(404, code, title);
    return id;
  };
  const customerId = (req: Request) =>
    idParam(req, "customerId", "customer_not_found", "Customer not found");
  const addressId = (req: Request) =>
    idParam(req, "addressId", "address_not_found", "Address not found");

  router.get(
    "/",
    requireShop(identity, "conversations.read"),
    limits.shop,
    limits.customers,
    async (req, res) => {
      const query = parse(listCustomersQuerySchema, req.query);
      res.json(
        customerPageSchema.parse(await customers.list(getAuth(req).userId, shopOf(req), query)),
      );
    },
  );

  router.post(
    "/",
    requireShop(identity, "messages.send"),
    limits.shop,
    limits.customers,
    async (req, res) => {
      const body = parse(createCustomerRequestSchema, req.body);
      res
        .status(201)
        .json(
          customerDetailSchema.parse(
            await customers.create(getAuth(req).userId, shopOf(req), body, req.requestId),
          ),
        );
    },
  );

  router.get(
    "/:customerId",
    requireShop(identity, "conversations.read"),
    limits.shop,
    limits.customers,
    async (req, res) => {
      const id = customerId(req);
      res.json(
        customerDetailSchema.parse(await customers.get(getAuth(req).userId, shopOf(req), id)),
      );
    },
  );

  router.patch(
    "/:customerId",
    requireShop(identity, "messages.send"),
    limits.shop,
    limits.customers,
    async (req, res) => {
      const id = customerId(req);
      const body = parse(updateCustomerRequestSchema, req.body);
      res.json(
        customerDetailSchema.parse(
          await customers.update(getAuth(req).userId, shopOf(req), id, body, req.requestId),
        ),
      );
    },
  );

  router.post(
    "/:customerId/addresses",
    requireShop(identity, "messages.send"),
    limits.shop,
    limits.customers,
    async (req, res) => {
      const id = customerId(req);
      const body = parse(createAddressRequestSchema, req.body);
      res
        .status(201)
        .json(
          customerAddressSchema.parse(
            await customers.addAddress(getAuth(req).userId, shopOf(req), id, body, req.requestId),
          ),
        );
    },
  );

  router.patch(
    "/:customerId/addresses/:addressId",
    requireShop(identity, "messages.send"),
    limits.shop,
    limits.customers,
    async (req, res) => {
      const id = customerId(req);
      const aid = addressId(req);
      const body = parse(updateAddressRequestSchema, req.body);
      res.json(
        customerAddressSchema.parse(
          await customers.updateAddress(
            getAuth(req).userId,
            shopOf(req),
            id,
            aid,
            body,
            req.requestId,
          ),
        ),
      );
    },
  );

  router.delete(
    "/:customerId/addresses/:addressId",
    requireShop(identity, "messages.send"),
    limits.shop,
    limits.customers,
    async (req, res) => {
      const id = customerId(req);
      const aid = addressId(req);
      await customers.deleteAddress(getAuth(req).userId, shopOf(req), id, aid, req.requestId);
      res.status(204).end();
    },
  );

  return router;
}
