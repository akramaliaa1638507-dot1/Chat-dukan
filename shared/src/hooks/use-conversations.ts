import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getConversation, listConversationMessages, listConversations, markConversationRead, sendConversationMessage, updateConversation } from "../api/endpoints.js";
import type { ListConversationsQuery, SendMessageRequest, UpdateConversationRequest } from "../schemas/conversations.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

const root = (userId: string | null, shopId: string | null) => ["me", userId, "shops", shopId, "conversations"] as const;

/**
 * How often an open inbox or thread asks again. There is no push channel yet, so a new customer message shows up within this
 * time. React Query pauses it while the tab or the app is in the background.
 */
export const INBOX_REFRESH_MS = 15_000;

export function useConversations(shopId: string | null, query: Partial<ListConversationsQuery> = {}) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "list", query],
    queryFn: () => listConversations(client, shopId as string, query),
    enabled: status === "signedIn" && shopId !== null,
    refetchInterval: INBOX_REFRESH_MS,
  });
}

export function useConversation(shopId: string | null, conversationId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "one", conversationId],
    queryFn: () => getConversation(client, shopId as string, conversationId as string),
    enabled: status === "signedIn" && shopId !== null && conversationId !== null,
    refetchInterval: INBOX_REFRESH_MS,
  });
}

/** The newest messages of a thread (one page). Older pages are loaded by the screen with `before`. */
export function useConversationMessages(shopId: string | null, conversationId: string | null, query: { before?: string; limit?: number } = {}) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "messages", conversationId, query],
    queryFn: () => listConversationMessages(client, shopId as string, conversationId as string, query),
    enabled: status === "signedIn" && shopId !== null && conversationId !== null,
    refetchInterval: query.before === undefined ? INBOX_REFRESH_MS : false,
  });
}

function useConversationMutation<V, R>(shopId: string | null, run: (client: ReturnType<typeof useApiClient>, shopId: string, v: V) => Promise<R>) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (v: V) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return run(client, shopId, v);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) }),
  });
}

export function useSendMessage(shopId: string | null, conversationId: string) {
  return useConversationMutation(shopId, (c, s, body: SendMessageRequest) => sendConversationMessage(c, s, conversationId, body));
}

export function useUpdateConversation(shopId: string | null, conversationId: string) {
  return useConversationMutation(shopId, (c, s, body: UpdateConversationRequest) => updateConversation(c, s, conversationId, body));
}

export function useMarkRead(shopId: string | null) {
  return useConversationMutation(shopId, (c, s, conversationId: string) => markConversationRead(c, s, conversationId));
}
