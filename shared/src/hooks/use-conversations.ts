import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createMessageMediaLink,
  getConversation,
  listConversationMessages,
  listConversations,
  markConversationRead,
  sendConversationMessage,
  updateConversation,
} from "../api/endpoints.js";
import type {
  ListConversationsQuery,
  SendMessageRequest,
  UpdateConversationRequest,
} from "../schemas/conversations.js";
import { useApiClient } from "./api-client-context.js";
import { inboxRefreshMs } from "../realtime/live-status.js";
import { useAuth } from "./auth-provider.js";

const root = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "conversations"] as const;

/** Used by the live channel (phase 20) to ask for the conversation lists again. */
export const conversationsRoot = root;

// How often an open inbox or thread asks again: every 15 seconds, or every 60 seconds while the live channel of the shop is
// connected (phase 20; see realtime/live-status.ts). React Query pauses it while the tab or the app is in the background.

export function useConversations(
  shopId: string | null,
  query: Partial<ListConversationsQuery> = {},
) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "list", query],
    queryFn: () => listConversations(client, shopId as string, query),
    enabled: status === "signedIn" && shopId !== null,
    refetchInterval: () => inboxRefreshMs(user?.id ?? null, shopId),
  });
}

export function useConversation(shopId: string | null, conversationId: string | null) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "one", conversationId],
    queryFn: () => getConversation(client, shopId as string, conversationId as string),
    enabled: status === "signedIn" && shopId !== null && conversationId !== null,
    refetchInterval: () => inboxRefreshMs(user?.id ?? null, shopId),
  });
}

/** The newest messages of a thread (one page). Older pages are loaded by the screen with `before`. */
export function useConversationMessages(
  shopId: string | null,
  conversationId: string | null,
  query: { before?: string; limit?: number } = {},
) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), "messages", conversationId, query],
    queryFn: () =>
      listConversationMessages(client, shopId as string, conversationId as string, query),
    enabled: status === "signedIn" && shopId !== null && conversationId !== null,
    refetchInterval:
      query.before === undefined ? () => inboxRefreshMs(user?.id ?? null, shopId) : false,
  });
}

function useConversationMutation<V, R>(
  shopId: string | null,
  run: (client: ReturnType<typeof useApiClient>, shopId: string, v: V) => Promise<R>,
) {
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
  return useConversationMutation(shopId, (c, s, body: SendMessageRequest) =>
    sendConversationMessage(c, s, conversationId, body),
  );
}

export function useUpdateConversation(shopId: string | null, conversationId: string) {
  return useConversationMutation(shopId, (c, s, body: UpdateConversationRequest) =>
    updateConversation(c, s, conversationId, body),
  );
}

export function useMarkRead(shopId: string | null) {
  return useConversationMutation(shopId, (c, s, conversationId: string) =>
    markConversationRead(c, s, conversationId),
  );
}

/**
 * A short-lived link to the file of one message (phase 22F). A mutation, not a query: every press makes a new link that dies after
 * 5 minutes, so nothing is cached or asked again by itself. `mutate(messageId)`; `reset()` forgets the link (the screen hides the file).
 */
export function useMessageMediaLink(shopId: string | null, conversationId: string) {
  const client = useApiClient();
  return useMutation({
    mutationFn: (messageId: string) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return createMessageMediaLink(client, shopId, conversationId, messageId);
    },
  });
}
