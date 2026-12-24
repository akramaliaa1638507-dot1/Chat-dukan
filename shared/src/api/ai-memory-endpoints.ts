import { z } from "zod";
import { memoryItemSchema, memoryListSchema } from "../schemas/ai-memory.js";
import type {
  CreateMemoryRequest,
  MemoryItem,
  MemoryList,
  UpdateMemoryRequest,
} from "../schemas/ai-memory.js";
import type { ApiClient } from "./client.js";

const base = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/ai/memory`;
const one = (shopId: string, itemId: string) => `${base(shopId)}/${encodeURIComponent(itemId)}`;

/** The assistant memory of THIS shop (phase 33B-3c routes, screens of 33B-3e). Reading needs ai.use; adding, changing and deleting need ai.manage; the server decides. */
export function listMemory(client: ApiClient, shopId: string): Promise<MemoryList> {
  return client.get(base(shopId), memoryListSchema);
}
export function addMemory(
  client: ApiClient,
  shopId: string,
  body: CreateMemoryRequest,
): Promise<MemoryItem> {
  return client.post(base(shopId), body, memoryItemSchema);
}
export function updateMemory(
  client: ApiClient,
  shopId: string,
  itemId: string,
  body: UpdateMemoryRequest,
): Promise<MemoryItem> {
  return client.patch(one(shopId, itemId), body, memoryItemSchema);
}
export function deleteMemory(client: ApiClient, shopId: string, itemId: string): Promise<null> {
  return client.delete(one(shopId, itemId), z.null());
}
