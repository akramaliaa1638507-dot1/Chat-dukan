import { Router } from "express";
import type { Request, RequestHandler } from "express";
import { shopifyConnectionStateSchema, shopifyOrdersSchema, shopifySignedQueryRequestSchema, shopifyStartResponseSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import type { ChannelGate } from "../modules/feature-flags/channel-gate.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { ShopifyConnectionService } from "../modules/shopify/connection.js";
import { HttpError } from "../problem.js";

/** Mounted at /v1/shops/:shopId/shopify (phase 185). Every route needs integrations.manage. No answer holds a token. */
export function shopifyConnectionRouter(identity: IdentityStore, service: ShopifyConnectionService, limits: { shop: RequestHandler; settings: RequestHandler }, gate?: ChannelGate): Router {
  const router = Router({ mergeParams: true });
  const shopOf = (req: Request): { id: string } => ({ id: getShop(req).id });
  const guard = [requireShop(identity, "integrations.manage"), limits.shop, limits.settings] as const;

  const queryOf = (req: Request): string => {
    const parsed = shopifySignedQueryRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(422, "validation_error", "Validation failed", undefined, {}, parsed.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })));
    }
    return parsed.data.query;
  };

  router.get("/", ...guard, async (req, res) => {
    res.json(shopifyConnectionStateSchema.parse(await service.state(getAuth(req).userId, shopOf(req))));
  });

  router.get("/orders", ...guard, async (req, res) => {
    res.json(shopifyOrdersSchema.parse(await service.orders(getAuth(req).userId, shopOf(req))));
  });

  router.post("/start", ...guard, async (req, res) => {
    if (gate && !(await gate.isOn(shopOf(req).id, "shopify"))) throw new HttpError(409, "channel_off", "Shopify is switched off for now");
    res.setHeader("Cache-Control", "no-store");
    res.json(shopifyStartResponseSchema.parse(await service.start(getAuth(req).userId, shopOf(req), queryOf(req))));
  });

  router.post("/complete", ...guard, async (req, res) => {
    if (gate && !(await gate.isOn(shopOf(req).id, "shopify"))) throw new HttpError(409, "channel_off", "Shopify is switched off for now");
    res.setHeader("Cache-Control", "no-store");
    res.json(shopifyConnectionStateSchema.parse(await service.complete(getAuth(req).userId, shopOf(req), queryOf(req), req.requestId)));
  });

  router.post("/disconnect", ...guard, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(shopifyConnectionStateSchema.parse(await service.disconnect(getAuth(req).userId, shopOf(req), req.requestId)));
  });

  return router;
}
