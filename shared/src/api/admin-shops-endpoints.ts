import { adminShopStateSchema, type AdminShopState, type AdminShopSuspendRequest } from "../admin-shops.js";
import { adminBillingResultSchema } from "../billing.js";
import type { ApiClient } from "./client.js";

export function getAdminShopState(client: ApiClient, shopId: string): Promise<AdminShopState> {
  return client.get(`/v1/admin/shops/state?shop_id=${encodeURIComponent(shopId)}`, adminShopStateSchema);
}
export function setAdminShopSuspended(client: ApiClient, body: AdminShopSuspendRequest) {
  return client.post("/v1/admin/shops/state", body, adminBillingResultSchema);
}
