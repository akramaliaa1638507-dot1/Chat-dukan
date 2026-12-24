import { budgetListSchema, killSwitchListSchema, usageSchema } from "../schemas/ai-limits.js";
import type {
  BudgetList,
  KillSwitchList,
  SetBudgetRequest,
  SetKillSwitchRequest,
  Usage,
} from "../schemas/ai-limits.js";
import type { ApiClient } from "./client.js";

const base = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/ai/limits`;

/** AI limits of THIS shop (phase 33-1 routes, screens of 33-3). Every route needs ai.manage; the server decides. */
export function getAiUsage(client: ApiClient, shopId: string, days: number): Promise<Usage> {
  return client.get(`${base(shopId)}/usage?days=${encodeURIComponent(String(days))}`, usageSchema);
}
export function listAiBudgets(client: ApiClient, shopId: string): Promise<BudgetList> {
  return client.get(`${base(shopId)}/budgets`, budgetListSchema);
}
export function setAiBudget(
  client: ApiClient,
  shopId: string,
  body: SetBudgetRequest,
): Promise<BudgetList> {
  return client.put(`${base(shopId)}/budgets`, body, budgetListSchema);
}
export function listAiSwitches(client: ApiClient, shopId: string): Promise<KillSwitchList> {
  return client.get(`${base(shopId)}/kill-switches`, killSwitchListSchema);
}
export function setAiSwitch(
  client: ApiClient,
  shopId: string,
  body: SetKillSwitchRequest,
): Promise<KillSwitchList> {
  return client.put(`${base(shopId)}/kill-switches`, body, killSwitchListSchema);
}
