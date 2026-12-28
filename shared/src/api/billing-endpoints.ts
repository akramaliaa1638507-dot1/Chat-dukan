import { adminClaimListSchema, type AdminClaimList, adminBillingResultSchema, billingManualSchema, type BillingClaimRequest, type BillingManual, billingCheckoutSchema, billingManageSchema, billingOffersSchema, billingStateSchema, type BillingOffers, type BillingState } from "../billing.js";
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
