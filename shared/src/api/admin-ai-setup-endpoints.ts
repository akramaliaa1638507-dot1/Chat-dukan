import {
  adminAiSetupSchema, adminFxRatesSchema, adminPlatformAgentSchema, adminPromptDetailSchema, adminPromptListSchema, adminPromptSavedSchema,
  type AdminAiSetup, type AdminFxRateRequest, type AdminFxRates, type AdminPlatformAgent, type AdminPlatformAgentRequest, type AdminPromptDetail, type AdminPromptList,
} from "../admin-ai-setup.js";
import type { adminAiModelRequestSchema, adminAiRouteRequestSchema, adminPromptChangeSchema, adminPromptCreateSchema } from "../admin-ai-setup.js";
import { adminBillingResultSchema } from "../billing.js";
import type { z } from "zod";
import type { ApiClient } from "./client.js";

export type AdminPromptCreateRequest = z.infer<typeof adminPromptCreateSchema>;
export type AdminPromptChangeRequest = z.infer<typeof adminPromptChangeSchema>;

const BASE = "/v1/admin/ai-setup";

export function getAdminAiSetup(client: ApiClient): Promise<AdminAiSetup> {
  return client.get(`${BASE}/models`, adminAiSetupSchema);
}
export function saveAdminAiModel(client: ApiClient, body: z.infer<typeof adminAiModelRequestSchema>) {
  return client.post(`${BASE}/models`, body, adminBillingResultSchema);
}
export function saveAdminAiRoute(client: ApiClient, body: z.infer<typeof adminAiRouteRequestSchema>) {
  return client.post(`${BASE}/routes`, body, adminBillingResultSchema);
}
export function getAdminPrompts(client: ApiClient): Promise<AdminPromptList> {
  return client.get(`${BASE}/prompts`, adminPromptListSchema);
}
export function getAdminPrompt(client: ApiClient, id: string): Promise<AdminPromptDetail> {
  return client.get(`${BASE}/prompts/${encodeURIComponent(id)}`, adminPromptDetailSchema);
}
export function createAdminPrompt(client: ApiClient, body: AdminPromptCreateRequest) {
  return client.post(`${BASE}/prompts`, body, adminPromptSavedSchema);
}
export function changeAdminPrompt(client: ApiClient, id: string, body: AdminPromptChangeRequest) {
  return client.post(`${BASE}/prompts/${encodeURIComponent(id)}/change`, body, adminPromptSavedSchema);
}
export function getAdminPlatformAgent(client: ApiClient): Promise<AdminPlatformAgent> {
  return client.get(`${BASE}/agent`, adminPlatformAgentSchema);
}
export function setAdminPlatformAgent(client: ApiClient, body: AdminPlatformAgentRequest) {
  return client.post(`${BASE}/agent`, body, adminBillingResultSchema);
}
export function getAdminFxRates(client: ApiClient): Promise<AdminFxRates> {
  return client.get(`${BASE}/rates`, adminFxRatesSchema);
}
export function setAdminFxRate(client: ApiClient, body: AdminFxRateRequest) {
  return client.post(`${BASE}/rates`, body, adminBillingResultSchema);
}
