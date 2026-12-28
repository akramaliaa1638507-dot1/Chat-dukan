import { Router } from "express";
import type { RequestHandler } from "express";
import { adminBillingResultSchema, adminClaimListSchema, adminPackListSchema, billingManualSchema, adminPlanListSchema, adminPriceListSchema, adminShopPlanListSchema, billingCheckoutSchema, billingManageSchema, billingOffersSchema, billingStateSchema } from "@chatdukan/shared";
import { getAuth } from "../auth/require-auth.js";
import { getShop, requireShop } from "../identity/middleware.js";
import type { IdentityStore } from "../identity/store.js";
import type { BillingCheckoutService } from "../modules/billing/checkout.js";
import type { BillingManualService } from "../modules/billing/manual.js";
import type { BillingService } from "../modules/billing/service.js";

/** Mounted at /v1/shops/:shopId/billing. A shop can never set its own plan or limits: it can only pay the provider (billing.manage, the owner). */
export function billingRouter(identity: IdentityStore, service: BillingService, limits: { shop: RequestHandler; settings: RequestHandler }, checkout: BillingCheckoutService, manual: BillingManualService): Router {
  const router = Router({ mergeParams: true });
  router.get("/manual", requireShop(identity, "billing.manage"), limits.shop, limits.settings, async (req, res) => {
    res.json(billingManualSchema.parse(await manual.state(getAuth(req).userId, getShop(req).id)));
  });
  router.post("/manual", requireShop(identity, "billing.manage"), limits.shop, limits.settings, async (req, res) => {
    await manual.submit(getAuth(req).userId, getShop(req).id, req.body);
    res.json({ saved: true });
  });
  router.get("/", requireShop(identity, "billing.read"), limits.shop, limits.settings, async (req, res) => {
    res.json(billingStateSchema.parse(await service.state(getAuth(req).userId, getShop(req).id)));
  });
  router.get("/offers", requireShop(identity, "billing.read"), limits.shop, limits.settings, async (req, res) => {
    res.json(billingOffersSchema.parse(await checkout.offers(getAuth(req).userId, getShop(req).id)));
  });
  router.post("/checkout", requireShop(identity, "billing.manage"), limits.shop, limits.settings, async (req, res) => {
    res.json(billingCheckoutSchema.parse(await checkout.checkout(getAuth(req).userId, getShop(req).id, req.body)));
  });
  router.post("/manage", requireShop(identity, "billing.manage"), limits.shop, limits.settings, async (req, res) => {
    res.json(billingManageSchema.parse(await checkout.manage(getAuth(req).userId, getShop(req).id)));
  });
  return router;
}

/** Mounted at /v1/admin/billing (phase 230). The database decides who may (active admin with MFA and the right role). */
export function adminBillingRouter(service: BillingService, limits: { settings: RequestHandler }, checkout: BillingCheckoutService, manual: BillingManualService): Router {
  const router = Router();
  const saved = adminBillingResultSchema.parse({ saved: true });
  router.get("/plans", limits.settings, async (req, res) => {
    res.json(adminPlanListSchema.parse(await service.adminPlans(getAuth(req).userId)));
  });
  router.post("/plans", limits.settings, async (req, res) => {
    await service.adminSavePlan(getAuth(req).userId, req.body);
    res.json(saved);
  });
  router.get("/usage", limits.settings, async (req, res) => {
    res.json(billingStateSchema.parse(await service.adminShopUsage(getAuth(req).userId, req.query)));
  });
  router.post("/topups", limits.settings, async (req, res) => {
    await service.adminAddTopup(getAuth(req).userId, req.body);
    res.json(saved);
  });
  router.get("/packs", limits.settings, async (req, res) => {
    res.json(adminPackListSchema.parse(await manual.adminPacks(getAuth(req).userId)));
  });
  router.post("/packs", limits.settings, async (req, res) => {
    await manual.adminSavePack(getAuth(req).userId, req.body);
    res.json(saved);
  });
  router.get("/claims", limits.settings, async (req, res) => {
    res.json(adminClaimListSchema.parse(await manual.adminClaims(getAuth(req).userId)));
  });
  router.post("/claims", limits.settings, async (req, res) => {
    await manual.adminDecide(getAuth(req).userId, req.body);
    res.json(saved);
  });
  router.get("/prices", limits.settings, async (req, res) => {
    res.json(adminPriceListSchema.parse(await checkout.adminPrices(getAuth(req).userId)));
  });
  router.post("/prices", limits.settings, async (req, res) => {
    await checkout.adminSetPrice(getAuth(req).userId, req.body);
    res.json(saved);
  });
  router.get("/shops", limits.settings, async (req, res) => {
    res.json(adminShopPlanListSchema.parse(await service.adminShops(getAuth(req).userId, req.query)));
  });
  router.post("/subscription", limits.settings, async (req, res) => {
    await service.adminSetSubscription(getAuth(req).userId, req.body);
    res.json(saved);
  });
  router.post("/override", limits.settings, async (req, res) => {
    await service.adminSetOverride(getAuth(req).userId, req.body);
    res.json(saved);
  });
  return router;
}
