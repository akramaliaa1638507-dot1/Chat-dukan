import { Router } from "express";
import type { Request, RequestHandler } from "express";
import { woocommerceConnectRequestSchema, woocommerceConnectionStateSchema, woocommerceOrdersSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import type { ChannelGate } from "../modules/feature-flags/channel-gate.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { WooCommerceConnectionService } from "../modules/woocommerce/connection.js";
import { HttpError } from "../problem.js";

/** Mounted at /v1/shops/:shopId/woocommerce (phase 194). Every route needs integrations.manage. No answer holds a key. */
export function woocommerceConnectionRouter(identity: IdentityStore, service: WooCommerceConnectionService, limits: { shop: RequestHandler; settings: RequestHandler }, gate?: ChannelGate): Router {
  const router = Router({ mergeParams: true });
  const shopOf = (req: Request): { id: string } => ({ id: getShop(req).id });
  const guard = [requireShop(identity, "integrations.manage"), limits.shop, limits.settings] as const;

  router.get("/", ...guard, async (req, res) => {
    res.json(woocommerceConnectionStateSchema.parse(await service.state(getAuth(req).userId, shopOf(req))));
  });

  router.get("/orders", ...guard, async (req, res) => {
    res.json(woocommerceOrdersSchema.parse(await service.orders(getAuth(req).userId, shopOf(req))));
  });

  router.post("/connect", ...guard, async (req, res) => {
    if (gate && !(await gate.isOn(shopOf(req).id, "woocommerce"))) throw new HttpError(409, "channel_off", "WooCommerce is switched off for now");
    res.setHeader("Cache-Control", "no-store");
    const parsed = woocommerceConnectRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(422, "validation_error", "Validation failed", undefined, {}, parsed.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })));
    }
    res.json(woocommerceConnectionStateSchema.parse(await service.connect(getAuth(req).userId, shopOf(req), parsed.data, req.requestId)));
  });

  router.post("/disconnect", ...guard, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(woocommerceConnectionStateSchema.parse(await service.disconnect(getAuth(req).userId, shopOf(req), req.requestId)));
  });

  return router;
}
