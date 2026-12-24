import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createAssistantThread,
  deleteAssistantThread,
  listAssistantMessages,
  listAssistantThreads,
  sendAssistantMessage,
  updateAssistantThread,
} from "../api/ai-assistant-endpoints.js";
import { pollDelay } from "../ai-assistant/logic.js";
import type {
  CreateAssistantThreadRequest,
  SendAssistantMessageRequest,
  UpdateAssistantThreadRequest,
} from "../schemas/ai-assistant.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const root = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "ai-assistant"] as const;

/** The person's own assistant threads in the active shop (phase 33B-3). Needs ai.use. `assistant_available` says whether the shop's assistant is switched on. */
export function useAssistantThreads(shopId: string | null, enabled = true) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "threads"],
    queryFn: () => listAssistantThreads(client, shopId as string),
    enabled: enabled && status === "signedIn" && shopId !== null,
  });
}

/**
 * The messages of one thread. While the last message is the person's, the list is asked for again every 3 seconds (the answer is made by
 * the worker, not in the request) and the polling stops when the answer is there or 3 minutes have passed (see `pollDelay`).
 */
export function useAssistantMessages(
  shopId: string | null,
  threadId: string | null,
  enabled = true,
) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "messages", threadId],
    queryFn: () => listAssistantMessages(client, shopId as string, threadId as string, 0),
    enabled: enabled && status === "signedIn" && shopId !== null && threadId !== null,
    refetchInterval: (query) => pollDelay(query.state.data?.messages ?? [], Date.now()),
  });
}

export function useCreateAssistantThread(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (body: CreateAssistantThreadRequest) =>
      shopId === null
        ? Promise.reject(new Error("no active shop"))
        : createAssistantThread(client, shopId, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) }),
  });
}

export function useUpdateAssistantThread(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (v: { threadId: string; body: UpdateAssistantThreadRequest }) =>
      shopId === null
        ? Promise.reject(new Error("no active shop"))
        : updateAssistantThread(client, shopId, v.threadId, v.body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) }),
  });
}

export function useDeleteAssistantThread(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (threadId: string) =>
      shopId === null
        ? Promise.reject(new Error("no active shop"))
        : deleteAssistantThread(client, shopId, threadId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) }),
  });
}

/** Sends one message. The screen makes the `idempotency_key` ONCE per message (a retry of the same message reuses it); the list then asks again and starts polling. */
export function useSendAssistantMessage(shopId: string | null, threadId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (body: SendAssistantMessageRequest) =>
      shopId === null || threadId === null
        ? Promise.reject(new Error("no active thread"))
        : sendAssistantMessage(client, shopId, threadId, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) }),
  });
}
