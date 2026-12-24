import { z } from "zod";
import {
  assistantMessageListSchema,
  assistantThreadListSchema,
  assistantThreadSchema,
  sendAssistantMessageResultSchema,
} from "../schemas/ai-assistant.js";
import type {
  AssistantMessageList,
  AssistantThread,
  AssistantThreadList,
  CreateAssistantThreadRequest,
  SendAssistantMessageRequest,
  SendAssistantMessageResult,
  UpdateAssistantThreadRequest,
} from "../schemas/ai-assistant.js";
import type { ApiClient } from "./client.js";

const base = (shopId: string) => `/v1/shops/${encodeURIComponent(shopId)}/ai/assistant`;
const one = (shopId: string, threadId: string) => `${base(shopId)}/${encodeURIComponent(threadId)}`;

/** The merchant assistant threads of THIS shop (phase 33B-2 routes, screens of 33B-3). Every route needs ai.use; a thread is private to its owner; the server decides. */
export function listAssistantThreads(
  client: ApiClient,
  shopId: string,
): Promise<AssistantThreadList> {
  return client.get(base(shopId), assistantThreadListSchema);
}
export function createAssistantThread(
  client: ApiClient,
  shopId: string,
  body: CreateAssistantThreadRequest,
): Promise<AssistantThread> {
  return client.post(base(shopId), body, assistantThreadSchema);
}
export function updateAssistantThread(
  client: ApiClient,
  shopId: string,
  threadId: string,
  body: UpdateAssistantThreadRequest,
): Promise<AssistantThread> {
  return client.patch(one(shopId, threadId), body, assistantThreadSchema);
}
export function deleteAssistantThread(
  client: ApiClient,
  shopId: string,
  threadId: string,
): Promise<null> {
  return client.delete(one(shopId, threadId), z.null());
}
/** Messages after `afterSeq` (0 = from the start), oldest first. */
export function listAssistantMessages(
  client: ApiClient,
  shopId: string,
  threadId: string,
  afterSeq: number,
): Promise<AssistantMessageList> {
  return client.get(
    `${one(shopId, threadId)}/messages?after_seq=${encodeURIComponent(String(afterSeq))}&limit=100`,
    assistantMessageListSchema,
  );
}
export function sendAssistantMessage(
  client: ApiClient,
  shopId: string,
  threadId: string,
  body: SendAssistantMessageRequest,
): Promise<SendAssistantMessageResult> {
  return client.post(`${one(shopId, threadId)}/messages`, body, sendAssistantMessageResultSchema);
}
