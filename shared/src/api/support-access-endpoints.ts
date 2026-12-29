import { adminSupportViewSchema, supportAccessStateSchema, type AdminSupportView, type AdminSupportViewRequest, type SupportAccessRequest, type SupportAccessState } from "../support-access.js";
import type { ApiClient } from "./client.js";

const base = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/support-access`;

export function getSupportAccess(client: ApiClient, shopId: string): Promise<SupportAccessState> {
  return client.get(base(shopId), supportAccessStateSchema);
}
export function setSupportAccess(client: ApiClient, shopId: string, body: SupportAccessRequest): Promise<SupportAccessState> {
  return client.put(base(shopId), body, supportAccessStateSchema);
}
export function viewShopForSupport(client: ApiClient, body: AdminSupportViewRequest): Promise<AdminSupportView> {
  return client.post("/v1/admin/support/view", body, adminSupportViewSchema);
}
