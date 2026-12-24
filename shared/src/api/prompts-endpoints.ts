import {
  promptListSchema,
  promptVersionDetailSchema,
  promptVersionSummarySchema,
} from "../schemas/prompts.js";
import type {
  CreatePromptRequest,
  PromptList,
  PromptVersionDetail,
  PromptVersionSummary,
  RetirePromptRequest,
  UpdatePromptRequest,
} from "../schemas/prompts.js";
import type { ApiClient } from "./client.js";

const base = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/ai/prompts`;
const one = (shopId: string, id: string) => `${base(shopId)}/${encodeURIComponent(id)}`;

/** Prompts of THIS shop (phase 25C routes, used by the instruction box screens of phase 30). Reading, drafting and sending to evaluation need ai.manage; approving, switching on and off need ai.approve. */
export function listPrompts(client: ApiClient, shopId: string): Promise<PromptList> {
  return client.get(base(shopId), promptListSchema);
}
export function getPrompt(
  client: ApiClient,
  shopId: string,
  id: string,
): Promise<PromptVersionDetail> {
  return client.get(one(shopId, id), promptVersionDetailSchema);
}
export function createPrompt(
  client: ApiClient,
  shopId: string,
  body: CreatePromptRequest,
): Promise<PromptVersionSummary> {
  return client.post(base(shopId), body, promptVersionSummarySchema);
}
export function updatePrompt(
  client: ApiClient,
  shopId: string,
  id: string,
  body: UpdatePromptRequest,
): Promise<PromptVersionSummary> {
  return client.put(one(shopId, id), body, promptVersionSummarySchema);
}
export function submitPrompt(
  client: ApiClient,
  shopId: string,
  id: string,
): Promise<PromptVersionSummary> {
  return client.post(`${one(shopId, id)}/submit`, {}, promptVersionSummarySchema);
}
export function revisePrompt(
  client: ApiClient,
  shopId: string,
  id: string,
): Promise<PromptVersionSummary> {
  return client.post(`${one(shopId, id)}/revise`, {}, promptVersionSummarySchema);
}
export function approvePrompt(
  client: ApiClient,
  shopId: string,
  id: string,
): Promise<PromptVersionSummary> {
  return client.post(`${one(shopId, id)}/approve`, {}, promptVersionSummarySchema);
}
export function activatePrompt(
  client: ApiClient,
  shopId: string,
  id: string,
): Promise<PromptVersionSummary> {
  return client.post(`${one(shopId, id)}/activate`, {}, promptVersionSummarySchema);
}
export function retirePrompt(
  client: ApiClient,
  shopId: string,
  id: string,
  body: RetirePromptRequest,
): Promise<PromptVersionSummary> {
  return client.post(`${one(shopId, id)}/retire`, body, promptVersionSummarySchema);
}
