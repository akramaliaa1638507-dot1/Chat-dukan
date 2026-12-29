import { adminAiUsageSchema, type AdminAiUsage, type AdminAiUsageDays, adminAiRunListSchema, type AdminAiRunList, adminAiCompanyBudgetListSchema, type AdminAiCompanyBudgetList, type AdminAiCompanyBudgetRequest, adminAiShopSchema, adminAiSwitchListSchema, type AdminAiBudgetRequest, type AdminAiHoldRequest, type AdminAiReleaseRequest, type AdminAiShop, type AdminAiSwitchList, type AdminAiSwitchRequest } from "../admin-ai.js";
import { adminBillingResultSchema } from "../billing.js";
import type { ApiClient } from "./client.js";

export function getAdminAiSwitches(client: ApiClient): Promise<AdminAiSwitchList> {
  return client.get("/v1/admin/ai/switches", adminAiSwitchListSchema);
}
export function getAdminAiShop(client: ApiClient, shopId: string): Promise<AdminAiShop> {
  return client.get(`/v1/admin/ai/shop?shop_id=${encodeURIComponent(shopId)}`, adminAiShopSchema);
}
export function getAdminAiCompanyBudget(client: ApiClient): Promise<AdminAiCompanyBudgetList> {
  return client.get("/v1/admin/ai/company-budget", adminAiCompanyBudgetListSchema);
}
export function getAdminAiRuns(client: ApiClient, failedOnly: boolean): Promise<AdminAiRunList> {
  return client.get(`/v1/admin/ai/runs?failed=${failedOnly}`, adminAiRunListSchema);
}
export type AdminAiChange =
  | { path: "company-budget"; body: AdminAiCompanyBudgetRequest }
  | { path: "switches"; body: AdminAiSwitchRequest }
  | { path: "hold"; body: AdminAiHoldRequest }
  | { path: "budget"; body: AdminAiBudgetRequest }
  | { path: "budget/release"; body: AdminAiReleaseRequest };
export function changeAdminAi(client: ApiClient, change: AdminAiChange) {
  return client.post(`/v1/admin/ai/${change.path}`, change.body, adminBillingResultSchema);
}

export function getAdminAiUsage(client: ApiClient, days: AdminAiUsageDays): Promise<AdminAiUsage> {
  return client.get(`/v1/admin/ai/usage?days=${days}`, adminAiUsageSchema);
}
