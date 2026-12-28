import { adminPriceListSchema, type AdminPriceList, type AdminPlanSave, type AdminPriceRequest, adminPlanListSchema, adminShopPlanListSchema, type AdminPlanList, type AdminShopPlanList, type AdminSubscriptionRequest, type AdminOverrideRequest, type AdminTopupRequest, adminPackListSchema, type AdminPackList, type AdminPackSave, adminClaimListSchema, type AdminClaimList, adminBillingResultSchema, billingManualSchema, type BillingClaimRequest, type BillingManual, billingCheckoutSchema, billingManageSchema, billingOffersSchema, billingStateSchema, type BillingOffers, type BillingState } from "../billing.js";
import type { ApiClient } from "./client.js";

export function getBillingState(client: ApiClient, shopId: string): Promise<BillingState> {
  return client.get(`/v1/shops/${encodeURIComponent(shopId)}/billing`, billingStateSchema);
}

const base = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/billing`;

export function getBillingOffers(client: ApiClient, shopId: string): Promise<BillingOffers> {
  return client.get(`${base(shopId)}/offers`, billingOffersSchema);
}
export function startBillingCheckout(client: ApiClient, shopId: string, planCode: string): Promise<{ url: string }> {
  return client.post(`${base(shopId)}/checkout`, { plan_code: planCode }, billingCheckoutSchema);
}
export function getBillingManage(client: ApiClient, shopId: string) {
  return client.post(`${base(shopId)}/manage`, {}, billingManageSchema);
}

export function getBillingManual(client: ApiClient, shopId: string): Promise<BillingManual> {
  return client.get(`${base(shopId)}/manual`, billingManualSchema);
}
export function submitBillingClaim(client: ApiClient, shopId: string, body: BillingClaimRequest) {
  return client.post(`${base(shopId)}/manual`, body, adminBillingResultSchema);
}

export function getAdminClaims(client: ApiClient): Promise<AdminClaimList> {
  return client.get("/v1/admin/billing/claims", adminClaimListSchema);
}
export function decideAdminClaim(client: ApiClient, body: { claim_id: string; approve: boolean; note: string }) {
  return client.post("/v1/admin/billing/claims", body, adminBillingResultSchema);
}

export function getAdminPacks(client: ApiClient): Promise<AdminPackList> {
  return client.get("/v1/admin/billing/packs", adminPackListSchema);
}
export function saveAdminPack(client: ApiClient, body: AdminPackSave) {
  return client.post("/v1/admin/billing/packs", body, adminBillingResultSchema);
}

export function getAdminPlans(client: ApiClient): Promise<AdminPlanList> {
  return client.get("/v1/admin/billing/plans", adminPlanListSchema);
}
export function getAdminShopPlans(client: ApiClient, search: string): Promise<AdminShopPlanList> {
  return client.get(`/v1/admin/billing/shops${search ? `?q=${encodeURIComponent(search)}` : ""}`, adminShopPlanListSchema);
}
export type AdminShopChange =
  | { path: "subscription"; body: AdminSubscriptionRequest }
  | { path: "override"; body: AdminOverrideRequest }
  | { path: "topups"; body: AdminTopupRequest };
export function changeAdminShop(client: ApiClient, change: AdminShopChange) {
  return client.post(`/v1/admin/billing/${change.path}`, change.body, adminBillingResultSchema);
}

export function saveAdminPlan(client: ApiClient, body: AdminPlanSave) {
  return client.post("/v1/admin/billing/plans", body, adminBillingResultSchema);
}
export function getAdminPrices(client: ApiClient): Promise<AdminPriceList> {
  return client.get("/v1/admin/billing/prices", adminPriceListSchema);
}
export function saveAdminPrice(client: ApiClient, body: AdminPriceRequest) {
  return client.post("/v1/admin/billing/prices", body, adminBillingResultSchema);
}

export function getAdminShopUsage(client: ApiClient, shopId: string): Promise<BillingState> {
  return client.get(`/v1/admin/billing/usage?shop_id=${encodeURIComponent(shopId)}`, billingStateSchema);
}
