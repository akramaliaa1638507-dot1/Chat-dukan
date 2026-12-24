import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listFollowups, markFollowupDone } from "../api/endpoints.js";
import { useApiClient } from "./api-client-context.js";
import { useAuth } from "./auth-provider.js";

// Phase 143: the follow-up tasks the merchant assistant set on one conversation. `enabled` is false for a person without conversations.read (the server would answer 403).
const root = (userId: string | null, shopId: string | null) =>
  ["me", userId, "shops", shopId, "ai-followups"] as const;

export function useFollowups(shopId: string | null, conversationId: string | null, enabled = true) {
  const client = useApiClient();
  const { status, user } = useAuth();
  return useQuery({
    queryKey: [...root(user?.id ?? null, shopId), conversationId] as const,
    queryFn: () => listFollowups(client, shopId as string, conversationId as string),
    enabled: enabled && status === "signedIn" && shopId !== null && conversationId !== null,
  });
}

/** Finishing a task refreshes the lists of this shop, so the screen shows what the server holds. */
export function useMarkFollowupDone(shopId: string | null) {
  const client = useApiClient();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: (taskId: string) => {
      if (shopId === null) return Promise.reject(new Error("no active shop"));
      return markFollowupDone(client, shopId, taskId);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: root(user?.id ?? null, shopId) }),
  });
}
